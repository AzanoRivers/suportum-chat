"""
Endpoints de gestion del proyecto para Suportum.

GET    /projects/verify             -> estado de la api_key (publico)
GET    /projects/maintenance-status -> { maintenance, message } (publico, b27)
PUT    /projects/maintenance        -> activa o apaga el mantenimiento (admin, b27)
GET    /projects/currency           -> { default, supported } (cualquier rol, b28)
PUT    /projects/currency           -> cambia la moneda por defecto (admin, b28)
GET    /projects/role-names         -> nombres mostrados de los roles (cualquier rol, b31)
PUT    /projects/role-names         -> cambia los nombres de los roles por idioma es y en (admin, b31, b34)
DELETE /projects/role-names         -> restablece los nombres de los roles (admin, b31)
GET    /projects/me            -> datos del proyecto (admin)
PATCH  /projects/me            -> actualiza name y/o settings (admin)
POST   /projects/me/rotate-key -> rota el api_key (admin)
POST   /projects/me/logo       -> sube logo (admin)
DELETE /projects/me/logo       -> elimina logo (admin)
"""
import asyncio
import base64
import json
import logging
import re
import secrets
from pathlib import Path
from typing import Any, Dict, Optional, Union

import aiosqlite
from fastapi import APIRouter, Body, Depends, File, HTTPException, Request, Response, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, StrictBool, StrictStr

from app.config import settings
from app.core.client_ip import client_ip as resolve_client_ip
from app.core import button_label, button_position, button_style, currency as currencies, home_title, maintenance, role_names as roles, theme, wallet
from app.core.domain import domain_allowed, domain_enforced, extract_request_domain
from app.core.errors import error_response
from app.core.guards import get_scoped_project, require_admin
from app.core.rate_limit import check_rate_limit
from app.core.security_events import (
    KIND_CURRENCY_CHANGED,
    KIND_MAINTENANCE_CHANGED,
    KIND_PROJECT_DOMAIN_POLICY_CHANGED,
    KIND_PROJECT_KEY_ROTATED,
    KIND_ROLE_NAMES_CHANGED,
    KIND_ROLE_NAMES_RESET,
    record_event,
)
from app.core.upload import (
    ALLOWED_MIMES,
    compress_to_webp,
    detect_mime,
    safe_branding_path,
)
from app.core.utils import now_iso
from app.database import get_db
from app.sockets.server import sio
from app.models.setup import ProjectVerifyResponse

logger = logging.getLogger("suportum")

router = APIRouter()

_PROJECT_FIELDS = "id, name, api_key, slug, settings, plan, is_active, enforce_domain, created_at, updated_at"

_LOGO_DATA_URI_RE = re.compile(
    r"^data:image/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=]+)$"
)


class ProjectPatchBody(BaseModel):
    name: Optional[str] = None
    settings: Optional[Dict[str, Any]] = None
    enforce_domain: Optional[StrictBool] = None


def _row_to_project(row) -> dict:
    d = dict(row)
    try:
        d["settings"] = json.loads(d.get("settings") or "{}")
    except (ValueError, TypeError):
        d["settings"] = {}
    d["is_active"] = bool(d.get("is_active", 1))
    d["enforce_domain"] = bool(d.get("enforce_domain", 1))
    return d


def _get_logo_url_from_settings(settings_raw: Optional[str]) -> Optional[str]:
    """Extrae logo_url del JSON de settings, o None si no hay."""
    if not settings_raw:
        return None
    try:
        parsed = json.loads(settings_raw)
    except (ValueError, TypeError):
        return None
    value = parsed.get("logo_url")
    if isinstance(value, str) and value:
        return value
    return None


# Nombre de archivo simple de un logo: sin barras, sin puntos al inicio, sin caracteres raros (el `..` se descarta aparte)
_LOGO_FILENAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")


def _project_logo_file(logo_url: Any, project_id: str) -> Optional[Path]:
    """
    Ruta absoluta del archivo de un `logo_url` SOLO si es EXACTAMENTE `/uploads/{project_id}/branding/<nombre simple>` del
    proyecto dado y queda dentro de `UPLOAD_DIR/{project_id}/branding`. Cualquier otra cosa (otro proyecto, `..`, barras
    extra, no es texto) devuelve None. No comprueba que el archivo exista.
    """
    if not isinstance(logo_url, str) or not project_id:
        return None
    prefix = f"/uploads/{project_id}/branding/"
    if not logo_url.startswith(prefix):
        return None
    name = logo_url[len(prefix):]
    if ".." in name or not _LOGO_FILENAME_RE.match(name):
        return None
    base = (Path(settings.UPLOAD_DIR).resolve() / project_id / "branding").resolve()
    target = (base / name).resolve()
    try:
        target.relative_to(base)
    except ValueError:
        return None
    return target


def _delete_logo_file(logo_url: str, project_id: str) -> None:
    """Elimina el archivo de disco del logo del proyecto `project_id` si existe. Una ruta de otro proyecto no se borra nunca."""
    target = _project_logo_file(logo_url, project_id)
    if target is None:
        return
    try:
        if target.is_file():
            target.unlink()
    except Exception:
        logger.warning("No se pudo eliminar el logo en disco: %s", target)


def _logo_url_acceptable(value: Any, current: Any, project_id: str) -> bool:
    """
    `settings.logo_url` llegado por `PATCH /projects/me` (distinto de null): solo el valor vigente o la ruta de un archivo que
    exista en el directorio de marca del proyecto del admin. El logo solo cambia de verdad por `POST /me/logo`.
    """
    if not isinstance(value, str):
        return False
    target = _project_logo_file(value, project_id)
    if target is None:
        return False
    if value == current:
        return True
    try:
        return target.is_file()
    except OSError:
        return False


def _set_logo_url(
    existing_settings_raw: Optional[str],
    new_logo_url: Optional[str],
) -> str:
    """Merge del campo logo_url en settings, preservando el resto del JSON."""
    if existing_settings_raw:
        try:
            parsed = json.loads(existing_settings_raw)
        except (ValueError, TypeError):
            parsed = {}
    else:
        parsed = {}
    if new_logo_url is None:
        parsed.pop("logo_url", None)
    else:
        parsed["logo_url"] = new_logo_url
    return json.dumps(parsed)


# ---------------------------------------------------------------------------
# Endpoint publico (sin JWT): se llama antes de que exista una sesion, para
# que el frontend decida si mostrar setup, login, o una pantalla de error.
# No debe filtrar nada del proyecto salvo el status.
# ---------------------------------------------------------------------------

@router.get("/verify", response_model=ProjectVerifyResponse)
async def verify_project(
    api_key: str,
    request: Request,
    db: aiosqlite.Connection = Depends(get_db),
) -> ProjectVerifyResponse:
    """
    Dado un api_key, informa en que estado esta para que el widget decida
    que pantalla mostrar antes de tener sesion: not_found, ready, o
    domain_mismatch. Bindea el proyecto al dominio del primer request
    resuelto que llega con domain = NULL (self-heal para proyectos creados
    antes de este feature, o si el bind inicial en /setup fallo).
    """
    client_ip = resolve_client_ip(request)
    if not check_rate_limit(f"verify:{client_ip}", 30, 60):
        raise HTTPException(status_code=429, detail="RATE_LIMITED")

    async with db.execute(
        "SELECT id, domain, enforce_domain, maintenance_enabled FROM projects WHERE api_key = ? AND is_active = 1",
        (api_key,),
    ) as cursor:
        project = await cursor.fetchone()

    if project is None:
        return ProjectVerifyResponse(status="not_found")

    in_maintenance = bool(project["maintenance_enabled"])

    request_domain = extract_request_domain(request)
    project_data = dict(project)

    # enforce_domain = 0: solo vale la api_key. No se compara ni se enlaza dominio (no se escribe `domain`).
    if not domain_enforced(project_data):
        return ProjectVerifyResponse(status="ready", maintenance=in_maintenance)

    if project["domain"] is None:
        # Primera vez que se ve esta key con un dominio resuelto: bindear.
        # Fail closed: si no se puede resolver el dominio del request, no
        # se bindea "None" ni se asume ready.
        if request_domain is None:
            return ProjectVerifyResponse(status="domain_mismatch")
        await db.execute(
            "UPDATE projects SET domain = ?, updated_at = ? WHERE id = ?",
            (request_domain, now_iso(), project["id"]),
        )
        await db.commit()
        return ProjectVerifyResponse(status="ready", maintenance=in_maintenance)

    if domain_allowed(project_data, request_domain):
        return ProjectVerifyResponse(status="ready", maintenance=in_maintenance)

    return ProjectVerifyResponse(status="domain_mismatch")


# ---------------------------------------------------------------------------
# b27: modo mantenimiento
# ---------------------------------------------------------------------------

MAINTENANCE_STATUS_MAX_PER_MINUTE = 60
_MAINTENANCE_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f]")


class MaintenanceBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: StrictBool
    message: Optional[StrictStr] = None


def _maintenance_view(state: maintenance.State) -> dict:
    return {"maintenance": state.enabled, "message": state.message if state.enabled else None}


@router.get("/maintenance-status")
async def maintenance_status(
    api_key: str,
    request: Request,
    db: aiosqlite.Connection = Depends(get_db),
):
    """
    Publico (sin JWT). Pide `api_key` y valida el dominio igual que /projects/verify, pero sin enlazar nunca el dominio. Una key
    invalida, un proyecto inactivo y un dominio que no corresponde dan la MISMA respuesta que un proyecto sin mantenimiento
    (`{maintenance: false, message: null}`): nada mas se revela y el texto del admin nunca sale a un origen ajeno.
    """
    client_ip = resolve_client_ip(request)
    if not check_rate_limit(f"maintenance_status:{client_ip}", MAINTENANCE_STATUS_MAX_PER_MINUTE, 60):
        raise HTTPException(status_code=429, detail="RATE_LIMITED")

    async with db.execute(
        "SELECT id, domain, enforce_domain, maintenance_enabled, maintenance_message, sessions_valid_after"
        " FROM projects WHERE api_key = ? AND is_active = 1",
        (api_key,),
    ) as cursor:
        row = await cursor.fetchone()

    generic = {"maintenance": False, "message": None}
    if row is None:
        return generic
    if not domain_allowed(dict(row), extract_request_domain(request)):
        return generic
    return _maintenance_view(maintenance.state_from_row(row))


@router.put("/maintenance")
async def set_maintenance(
    body: MaintenanceBody,
    request: Request,
    scoped: dict = require_admin,
    db: aiosqlite.Connection = Depends(get_db),
):
    """
    Activa o apaga el mantenimiento (solo admin). Activar guarda el texto opcional (max 200), fija `sessions_valid_after = ahora`
    (los tokens de client y agent de antes quedan vencidos) y desconecta ya los sockets de no admin del proyecto. Desactivar borra
    el texto, no toca `sessions_valid_after` y avisa a los admin conectados con `maintenance:ended`.
    """
    project_id: str = scoped["project"]["id"]

    message: Optional[str] = None
    if body.enabled and body.message is not None:
        message = body.message.strip()
        if len(message) > maintenance.MESSAGE_MAX or _MAINTENANCE_CONTROL_RE.search(message):
            return error_response("VALIDATION_ERROR", 422)
        message = message or None

    async with db.execute("SELECT api_key FROM projects WHERE id = ? AND is_active = 1", (project_id,)) as cursor:
        project_row = await cursor.fetchone()
    if project_row is None:
        return error_response("NOT_FOUND", 404)
    namespace = "/" + project_row["api_key"]

    state = await maintenance.apply_change(db, project_id, body.enabled, message)

    # Sin el texto del mensaje: es contenido libre del admin
    await record_event(
        db,
        KIND_MAINTENANCE_CHANGED,
        "info",
        {"user_id": scoped["user_id"], "enabled": state.enabled},
        project_id=project_id,
        ip=resolve_client_ip(request),
    )
    logger.info("maintenance_changed project=%s user=%s enabled=%s", project_id, scoped["user_id"], state.enabled)

    if state.enabled:
        await maintenance.disconnect_non_admin(sio, namespace)
    else:
        await maintenance.notify_ended(sio, namespace)
    return _maintenance_view(state)


# ---------------------------------------------------------------------------
# b28: moneda del chat
# ---------------------------------------------------------------------------

class CurrencyBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    default: Any = None


def _currency_view(default: str) -> dict:
    return {
        "default": default,
        "supported": currencies.supported_currencies(),
        "decimals": dict(currencies.CURRENCY_DECIMALS),
    }


@router.get("/currency")
async def get_currency(
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    """Moneda por defecto del chat y lista cerrada de monedas aceptadas (cualquier rol). `decimals` por moneda es informativo."""
    return _currency_view(await wallet.project_currency(db, scoped["project"]["id"]))


@router.put("/currency")
async def set_currency(
    body: CurrencyBody,
    request: Request,
    scoped: dict = require_admin,
    db: aiosqlite.Connection = Depends(get_db),
):
    """
    Cambia la moneda por defecto (solo admin), guardada en `settings.wallet_currency`. No convierte ni toca ordenes ni saldos
    existentes. Una moneda fuera de la lista responde 422 CURRENCY_NOT_SUPPORTED con `supported`.
    """
    project_id: str = scoped["project"]["id"]
    if not isinstance(body.default, str):
        return error_response("VALIDATION_ERROR", 400)
    if not currencies.is_supported(body.default):
        return currencies.not_supported_response()

    async with db.execute("SELECT settings FROM projects WHERE id = ? AND is_active = 1", (project_id,)) as cursor:
        row = await cursor.fetchone()
    if row is None:
        return error_response("NOT_FOUND", 404)
    try:
        current = json.loads(row["settings"] or "{}")
    except (ValueError, TypeError):
        current = {}
    if not isinstance(current, dict):
        current = {}
    previous = await wallet.project_currency(db, project_id)
    current["wallet_currency"] = body.default
    await db.execute(
        "UPDATE projects SET settings = ?, updated_at = ? WHERE id = ?",
        (json.dumps(current), now_iso(), project_id),
    )
    await db.commit()

    await record_event(
        db,
        KIND_CURRENCY_CHANGED,
        "info",
        {"user_id": scoped["user_id"], "from": previous, "to": body.default},
        project_id=project_id,
        ip=resolve_client_ip(request),
    )
    logger.info("currency_changed project=%s user=%s to=%s", project_id, scoped["user_id"], body.default)
    return _currency_view(body.default)


# ---------------------------------------------------------------------------
# b31: nombres personalizados de los roles
# ---------------------------------------------------------------------------

async def _load_settings(db: aiosqlite.Connection, project_id: str) -> Optional[Dict[str, Any]]:
    """Settings del proyecto activo (siempre filtrado por project_id), o None si no existe."""
    async with db.execute("SELECT settings FROM projects WHERE id = ? AND is_active = 1", (project_id,)) as cursor:
        row = await cursor.fetchone()
    return None if row is None else roles.parse_settings(row["settings"])


async def _store_settings(db: aiosqlite.Connection, project_id: str, new_settings: Dict[str, Any]) -> None:
    await db.execute(
        "UPDATE projects SET settings = ?, updated_at = ? WHERE id = ?",
        (json.dumps(new_settings), now_iso(), project_id),
    )
    await db.commit()


async def _namespace_of(db: aiosqlite.Connection, project_id: str) -> Optional[str]:
    async with db.execute("SELECT api_key FROM projects WHERE id = ? AND is_active = 1", (project_id,)) as cursor:
        row = await cursor.fetchone()
    return None if row is None else "/" + row["api_key"]


@router.get("/role-names")
async def get_role_names(
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    """
    Nombres mostrados de los roles por idioma (cualquier rol autenticado): siempre los 3 roles y los idiomas de `roles.LANGS`.
    `null` en un idioma: se usa el nombre por defecto del frontend. Un valor guardado con el formato viejo (un texto por rol)
    cuenta para todos los idiomas.
    """
    current = await _load_settings(db, scoped["project"]["id"])
    if current is None:
        return error_response("NOT_FOUND", 404)
    return roles.view(roles.from_settings(current))


@router.put("/role-names")
async def set_role_names(
    request: Request,
    body: Any = Body(...),
    scoped: dict = require_admin,
    db: aiosqlite.Connection = Depends(get_db),
):
    """
    Cambia los nombres mostrados de los roles por idioma (solo admin), guardados en `settings.role_names` como
    `{rol: {idioma: texto}}` (el resto de `settings` se conserva). Cuerpo estricto `{client?, agent?, admin?}`, cada rol un objeto
    `{es?, en?}` o `null`. Rol ausente no se toca, rol `null` borra sus idiomas, idioma ausente no se toca, idioma `null` borra
    ese idioma. Cada nombre se recorta y debe tener 1 a 24 caracteres sin control, `<` ni `>` (422 ROLE_NAME_INVALID); dentro
    de un mismo idioma los nombres de los tres roles no pueden repetirse sin importar mayusculas ni acentos (422
    ROLE_NAME_DUPLICATE), el mismo texto en idiomas distintos es valido. Sin cambios reales no se guarda, ni se audita, ni se avisa
    por socket. Tras un cambio se emite `roles:updated` al namespace del proyecto. El evento de seguridad lleva los roles y los
    idiomas tocados, nunca los textos.
    """
    project_id: str = scoped["project"]["id"]

    changes, error_code = roles.parse_changes(body)
    if changes is None:
        return error_response(error_code or roles.CODE_VALIDATION, 422 if error_code == roles.CODE_INVALID else 400)

    current = await _load_settings(db, project_id)
    if current is None:
        return error_response("NOT_FOUND", 404)
    previous = roles.from_settings(current)
    result = roles.apply_changes(previous, changes)
    if roles.has_duplicates(result):
        return error_response(roles.CODE_DUPLICATE, 422)

    touched_roles, touched_langs = roles.touched(previous, result)
    if not touched_roles:
        return roles.view(previous)

    await _store_settings(db, project_id, roles.apply_to_settings(current, result))

    await record_event(
        db,
        KIND_ROLE_NAMES_CHANGED,
        "info",
        {"user_id": scoped["user_id"], "roles": touched_roles, "languages": touched_langs},
        project_id=project_id,
        ip=resolve_client_ip(request),
    )
    logger.info(
        "role_names_changed project=%s user=%s roles=%s languages=%s",
        project_id,
        scoped["user_id"],
        ",".join(touched_roles),
        ",".join(touched_langs),
    )

    namespace = await _namespace_of(db, project_id)
    if namespace is not None:
        await roles.broadcast_updated(sio, namespace)
    return roles.view(result)


@router.delete("/role-names", status_code=204)
async def reset_role_names(
    request: Request,
    scoped: dict = require_admin,
    db: aiosqlite.Connection = Depends(get_db),
):
    """
    Restablece los tres nombres (solo admin): quita `role_names` de `settings` y conserva el resto. 204. Si ya no habia nombres
    propios no se guarda, ni se audita, ni se avisa por socket; si los habia se emite `roles:updated`.
    """
    project_id: str = scoped["project"]["id"]
    current = await _load_settings(db, project_id)
    if current is None:
        return error_response("NOT_FOUND", 404)
    previous = roles.from_settings(current)
    had_names = roles.has_any(previous) or roles.SETTINGS_KEY in current
    if not had_names:
        return Response(status_code=204)

    await _store_settings(db, project_id, roles.apply_to_settings(current, roles.empty_names()))

    cleared = [role for role in roles.ROLES if any(previous[role].values())]
    await record_event(
        db,
        KIND_ROLE_NAMES_RESET,
        "info",
        {"user_id": scoped["user_id"], "roles": cleared},
        project_id=project_id,
        ip=resolve_client_ip(request),
    )
    logger.info("role_names_reset project=%s user=%s", project_id, scoped["user_id"])

    namespace = await _namespace_of(db, project_id)
    if namespace is not None:
        await roles.broadcast_updated(sio, namespace)
    return Response(status_code=204)


# ---------------------------------------------------------------------------
# Endpoints de administracion del proyecto (requieren JWT de admin)
# ---------------------------------------------------------------------------

def _checked_role_names(raw: Any) -> Union[roles.RoleNames, JSONResponse]:
    """
    Valida un `role_names` llegado por `PATCH /projects/me` con las mismas reglas que PUT /projects/role-names: un objeto con
    solo client, agent y admin, cada uno `{es?, en?}` (texto valido o null) o null; un texto suelto como valor de rol es
    VALIDATION_ERROR. Aqui el objeto REEMPLAZA todo lo guardado (lo ausente queda sin nombre); `null` lo restablece. Devuelve
    los nombres normalizados o la respuesta de error.
    """
    if raw is None:
        return roles.empty_names()
    changes, error_code = roles.parse_changes(raw)
    if changes is None:
        return error_response(error_code or roles.CODE_VALIDATION, 422 if error_code == roles.CODE_INVALID else 400)
    names = roles.apply_changes(roles.empty_names(), changes)
    if roles.has_duplicates(names):
        return error_response(roles.CODE_DUPLICATE, 422)
    return names


@router.get("/me")
async def get_project_me(
    scoped: dict = require_admin,
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    project_id: str = scoped["project"]["id"]
    async with db.execute(
        f"SELECT {_PROJECT_FIELDS} FROM projects WHERE id = ? AND is_active = 1",
        (project_id,),
    ) as cursor:
        row = await cursor.fetchone()
    if row is None:
        return error_response("NOT_FOUND", 404)
    return _row_to_project(row)


@router.patch("/me")
async def update_project_me(
    body: ProjectPatchBody,
    request: Request,
    scoped: dict = require_admin,
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    project_id: str = scoped["project"]["id"]

    # Cargar datos actuales (necesitamos settings para merge)
    async with db.execute(
        f"SELECT {_PROJECT_FIELDS} FROM projects WHERE id = ? AND is_active = 1",
        (project_id,),
    ) as cursor:
        row = await cursor.fetchone()
    if row is None:
        return error_response("NOT_FOUND", 404)

    project = dict(row)

    project_settings = roles.parse_settings(project.get("settings"))

    # Construir campos a actualizar (nombres hardcodeados, no de inputs del usuario)
    update_fields = {}

    if body.name is not None:
        stripped = body.name.strip()
        if stripped:
            update_fields["name"] = stripped

    logo_file_to_delete: Optional[str] = None
    if body.settings is not None:
        # b39: `logo_url` solo se acepta como null (quita el logo y su archivo), el valor vigente o la ruta de un archivo del
        # directorio de marca de ESTE proyecto. Cualquier otra cosa (ruta de otro proyecto, `..`, no texto) se rechaza
        # sin guardar nada del PATCH.
        logo_cleared = False
        if "logo_url" in body.settings:
            requested_logo = body.settings["logo_url"]
            current_logo = project_settings.get("logo_url")
            if requested_logo is None:
                logo_cleared = True
                if isinstance(current_logo, str) and current_logo:
                    logo_file_to_delete = current_logo
            elif not _logo_url_acceptable(requested_logo, current_logo, project_id):
                return error_response("LOGO_URL_INVALID", 422)
        # b28: la moneda por defecto solo se cambia con un valor de la lista cerrada (tambien por esta via)
        if "wallet_currency" in body.settings and not currencies.is_supported(body.settings["wallet_currency"]):
            return currencies.not_supported_response()
        existing = project_settings
        merged = {**existing, **body.settings}
        if logo_cleared:
            merged.pop("logo_url", None)
        # b31: los nombres de los roles tambien pasan por la misma validacion por esta via (se normalizan al guardar)
        if roles.SETTINGS_KEY in body.settings:
            checked = _checked_role_names(body.settings[roles.SETTINGS_KEY])
            if isinstance(checked, JSONResponse):
                return checked
            merged = roles.apply_to_settings(merged, checked)
        # b32: la etiqueta del boton de chat se valida (y se recorta) tambien por esta via; vacia o null la quita
        if button_label.SETTINGS_KEY in body.settings:
            label_ok, label = button_label.check_for_write(body.settings[button_label.SETTINGS_KEY])
            if not label_ok:
                return error_response(button_label.CODE_INVALID, 422)
            merged = button_label.apply_to_settings(merged, label)
        # b33: la posicion por defecto del boton (4 esquinas) se valida y normaliza tambien por esta via; vacia o null la quita
        if button_position.SETTINGS_KEY in body.settings:
            position_ok, position = button_position.check_for_write(body.settings[button_position.SETTINGS_KEY])
            if not position_ok:
                return error_response(button_position.CODE_INVALID, 422)
            merged = button_position.apply_to_settings(merged, position)
        # b36: el titulo del inicio por idioma (es y en) se valida y normaliza tambien por esta via; null, {} o idiomas vacios lo quitan
        if home_title.SETTINGS_KEY in body.settings:
            title_ok, titles = home_title.check_for_write(body.settings[home_title.SETTINGS_KEY])
            if not title_ok:
                return error_response(home_title.CODE_INVALID, 422)
            merged = home_title.apply_to_settings(merged, titles)
        # b37: el tema por defecto del proyecto se valida contra la lista cerrada (id actual, nunca el obsoleto); vacio o null lo quita
        if theme.SETTINGS_KEY in body.settings:
            theme_ok, theme_id = theme.check_for_write(body.settings[theme.SETTINGS_KEY])
            if not theme_ok:
                return error_response(theme.CODE_INVALID, 422)
            merged = theme.apply_to_settings(merged, theme_id)
        # b38: el estilo por defecto del boton flotante se valida contra la lista cerrada (9 ids); vacio o null lo quita
        if button_style.SETTINGS_KEY in body.settings:
            style_ok, style_id = button_style.check_for_write(body.settings[button_style.SETTINGS_KEY])
            if not style_ok:
                return error_response(button_style.CODE_INVALID, 422)
            merged = button_style.apply_to_settings(merged, style_id)
        update_fields["settings"] = json.dumps(merged)

    names_changed = (
        body.settings is not None
        and roles.SETTINGS_KEY in body.settings
        and roles.from_settings(json.loads(update_fields["settings"])) != roles.from_settings(project_settings)
    )

    policy_changed = False
    if body.enforce_domain is not None:
        new_value = 1 if body.enforce_domain else 0
        policy_changed = new_value != int(project.get("enforce_domain", 1))
        update_fields["enforce_domain"] = new_value

    update_fields["updated_at"] = now_iso()

    # SET clause: column names son strings literales del codigo, no del usuario
    set_clause = ", ".join(f"{col} = ?" for col in update_fields)
    params = list(update_fields.values()) + [project_id]
    await db.execute(
        f"UPDATE projects SET {set_clause} WHERE id = ?",
        params,
    )
    await db.commit()

    if policy_changed:
        await record_event(
            db,
            KIND_PROJECT_DOMAIN_POLICY_CHANGED,
            "warning",
            {"user_id": scoped["user_id"], "enforce_domain": bool(body.enforce_domain)},
            project_id=project_id,
            ip=resolve_client_ip(request),
        )
        logger.info("project_domain_policy_changed project=%s user=%s", project_id, scoped["user_id"])

    if logo_file_to_delete:
        _delete_logo_file(logo_file_to_delete, project_id)

    if names_changed:
        # b39: la misma auditoria que PUT /projects/role-names (roles e idiomas tocados, nunca los textos)
        touched_roles, touched_langs = roles.touched(
            roles.from_settings(project_settings),
            roles.from_settings(json.loads(update_fields["settings"])),
        )
        if touched_roles:
            await record_event(
                db,
                KIND_ROLE_NAMES_CHANGED,
                "info",
                {"user_id": scoped["user_id"], "roles": touched_roles, "languages": touched_langs},
                project_id=project_id,
                ip=resolve_client_ip(request),
            )
            logger.info(
                "role_names_changed project=%s user=%s roles=%s languages=%s",
                project_id,
                scoped["user_id"],
                ",".join(touched_roles),
                ",".join(touched_langs),
            )
        await roles.broadcast_updated(sio, "/" + project["api_key"])

    # Retornar estado actualizado
    async with db.execute(
        f"SELECT {_PROJECT_FIELDS} FROM projects WHERE id = ?",
        (project_id,),
    ) as cursor:
        updated_row = await cursor.fetchone()
    return _row_to_project(updated_row)


ROTATE_KEY_MAX_PER_HOUR = 5
ROTATE_KEY_WINDOW_SECONDS = 3600


@router.post("/me/rotate-key")
async def rotate_project_key(
    request: Request,
    scoped: dict = require_admin,
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    """
    Rota la api_key publica del proyecto (solo admin, 5 por hora por proyecto). La clave anterior deja de funcionar al
    instante (un UPDATE atomico; toda busqueda por api_key lee la base). No cambia `domain` ni invalida JWT (llevan
    `project_id`, no la clave). Formato: `sproj_` + 32 hex, igual que /setup. La clave nueva solo viaja en esta respuesta.
    """
    project_id: str = scoped["project"]["id"]
    if not check_rate_limit(f"rotate_key:{project_id}", ROTATE_KEY_MAX_PER_HOUR, ROTATE_KEY_WINDOW_SECONDS):
        raise HTTPException(
            status_code=429,
            detail="RATE_LIMITED",
            headers={"Retry-After": str(ROTATE_KEY_WINDOW_SECONDS)},
        )
    new_key = f"sproj_{secrets.token_hex(16)}"
    await db.execute(
        "UPDATE projects SET api_key = ?, updated_at = ? WHERE id = ?",
        (new_key, now_iso(), project_id),
    )
    await db.commit()
    await record_event(
        db,
        KIND_PROJECT_KEY_ROTATED,
        "info",
        {"user_id": scoped["user_id"]},
        project_id=project_id,
        ip=resolve_client_ip(request),
    )
    logger.info("project_key_rotated project=%s user=%s", project_id, scoped["user_id"])
    return {"api_key": new_key, "warning": "UPDATE_EVERYWHERE"}


@router.post("/me/logo")
async def upload_project_logo(
    file: UploadFile = File(...),
    scoped: dict = require_admin,
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    """
    Sube un logo para el proyecto. Valida MIME por magic bytes, tamano
    maximo (MAX_LOGO_SIZE_MB) y dimensiones maximas (MAX_LOGO_DIMENSION_PX).
    Comprime a WebP y guarda en UPLOAD_DIR/{project_id}/branding/logo-{uuid}.webp.
    """
    project_id: str = scoped["project"]["id"]

    # 1. Leer archivo con limite de tamano
    max_bytes = settings.MAX_LOGO_SIZE_MB * 1024 * 1024
    data = await file.read(max_bytes + 1)

    if len(data) > max_bytes:
        return error_response("UPLOAD_TOO_LARGE", 413)

    if not data:
        return error_response("UPLOAD_CORRUPT", 422)

    # 2. Validar MIME por magic bytes
    detected_mime = detect_mime(data)
    if detected_mime not in ALLOWED_MIMES:
        return error_response("UPLOAD_TYPE_NOT_SUPPORTED", 415)

    # 3. Comprimir a WebP (sincrono, llamado con asyncio.to_thread)
    try:
        webp_bytes, img_width, img_height = await asyncio.to_thread(
            compress_to_webp,
            data,
            settings.MAX_LOGO_DIMENSION_PX,
        )
    except Exception:
        logger.exception("Error al comprimir logo para proyecto %s", project_id)
        return error_response("UPLOAD_CORRUPT", 422)

    # 4. Generar path seguro y guardar archivo
    try:
        file_path, filename = safe_branding_path(settings.UPLOAD_DIR, project_id)
        file_path.write_bytes(webp_bytes)
    except Exception:
        logger.exception("Error al guardar logo en disco para proyecto %s", project_id)
        return error_response("IMAGE_SAVE_ERROR", 500)

    # 5. Cargar settings actuales y eliminar logo anterior si existe
    async with db.execute(
        "SELECT settings FROM projects WHERE id = ? AND is_active = 1",
        (project_id,),
    ) as cursor:
        row = await cursor.fetchone()
    if row is None:
        # Rollback: eliminar el archivo recien guardado
        try:
            file_path.unlink(missing_ok=True)
        except Exception:
            pass
        return error_response("NOT_FOUND", 404)

    existing_settings_raw: Optional[str] = row["settings"]
    old_logo_url = _get_logo_url_from_settings(existing_settings_raw)
    if old_logo_url:
        _delete_logo_file(old_logo_url, project_id)

    # 6. Construir nueva URL publica y mergear en settings
    public_url = f"/uploads/{project_id}/branding/{filename}"
    new_settings_json = _set_logo_url(existing_settings_raw, public_url)

    await db.execute(
        "UPDATE projects SET settings = ?, updated_at = ? WHERE id = ?",
        (new_settings_json, now_iso(), project_id),
    )
    await db.commit()

    return {"logo_url": public_url}


@router.delete("/me/logo")
async def delete_project_logo(
    scoped: dict = require_admin,
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    """Elimina el logo actual del proyecto y limpia el archivo del disco."""
    project_id: str = scoped["project"]["id"]

    async with db.execute(
        "SELECT settings FROM projects WHERE id = ? AND is_active = 1",
        (project_id,),
    ) as cursor:
        row = await cursor.fetchone()
    if row is None:
        return error_response("NOT_FOUND", 404)

    existing_settings_raw: Optional[str] = row["settings"]
    current_logo_url = _get_logo_url_from_settings(existing_settings_raw)
    if not current_logo_url:
        return error_response("LOGO_NOT_FOUND", 404)

    # Eliminar archivo del disco (try/except dentro de helper, no rompe)
    _delete_logo_file(current_logo_url, project_id)

    # Limpiar campo en settings
    new_settings_json = _set_logo_url(existing_settings_raw, None)
    await db.execute(
        "UPDATE projects SET settings = ?, updated_at = ? WHERE id = ?",
        (new_settings_json, now_iso(), project_id),
    )
    await db.commit()

    return {"logo_url": None}


# ---------------------------------------------------------------------------
# Helper publico: procesar logo_data base64 (usado por setup.py)
# ---------------------------------------------------------------------------

async def process_logo_data_uri(
    logo_data: str,
    project_id: str,
) -> Optional[str]:
    """
    Procesa un logo en formato data URI base64 y lo guarda en branding/.
    Retorna la URL publica o None si el formato es invalido.

    Errores:
    - 413 si los bytes decodificados > MAX_LOGO_SIZE_MB
    - 415 si MIME no permitido
    - 422 si base64 invalido, MIME por magic bytes falla, o no se puede comprimir
    - 500 si falla el guardado en disco

    Levanta HTTPException con el codigo correspondiente.
    """
    from fastapi import HTTPException

    match = _LOGO_DATA_URI_RE.match(logo_data)
    if not match:
        raise HTTPException(
            status_code=422,
            detail={"error": {"code": "UPLOAD_TYPE_NOT_SUPPORTED"}},
        )

    base64_payload = match.group(2)
    try:
        raw_bytes = base64.b64decode(base64_payload, validate=True)
    except Exception:
        raise HTTPException(
            status_code=422,
            detail={"error": {"code": "UPLOAD_CORRUPT"}},
        )

    max_bytes = settings.MAX_LOGO_SIZE_MB * 1024 * 1024
    if len(raw_bytes) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail={"error": {"code": "UPLOAD_TOO_LARGE"}},
        )

    detected_mime = detect_mime(raw_bytes)
    if detected_mime not in ALLOWED_MIMES:
        raise HTTPException(
            status_code=415,
            detail={"error": {"code": "UPLOAD_TYPE_NOT_SUPPORTED"}},
        )

    try:
        webp_bytes, _w, _h = await asyncio.to_thread(
            compress_to_webp,
            raw_bytes,
            settings.MAX_LOGO_DIMENSION_PX,
        )
    except Exception:
        raise HTTPException(
            status_code=422,
            detail={"error": {"code": "UPLOAD_CORRUPT"}},
        )

    try:
        file_path, filename = safe_branding_path(settings.UPLOAD_DIR, project_id)
        file_path.write_bytes(webp_bytes)
    except Exception:
        raise HTTPException(
            status_code=500,
            detail={"error": {"code": "IMAGE_SAVE_ERROR"}},
        )

    return f"/uploads/{project_id}/branding/{filename}"
