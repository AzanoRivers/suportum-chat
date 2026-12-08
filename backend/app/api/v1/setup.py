import asyncio
import json
import logging
import re
import secrets
from datetime import datetime, timezone
from sqlite3 import IntegrityError
from typing import Optional
from uuid import uuid4

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException, Request

from app.config import settings
from app.core import button_label, button_position, button_style, home_title, theme
from app.core.auth import hash_password
from app.core.client_ip import client_ip as resolve_client_ip
from app.core.domain import extract_request_domain
from app.core.errors import DATA_IN_USE, PUBLIC_CONFLICT_CODES
from app.core.rate_limit import check_rate_limit
from app.database import get_db
from app.models.setup import (
    HealthResponse,
    SetupCreateRequest,
    SetupCreateResponse,
)
from app.services.email import send_user_welcome
from app.api.v1.projects import process_logo_data_uri

logger = logging.getLogger("suportum")

router = APIRouter()


def _make_slug(name: str) -> str:
    """Genera un slug URL-safe a partir del nombre del proyecto."""
    slug = name.lower().strip()
    slug = re.sub(r"[^a-z0-9\s-]", "", slug)
    slug = re.sub(r"\s+", "-", slug)
    slug = re.sub(r"-+", "-", slug)
    slug = slug.strip("-")[:40]
    return slug or "project"


SLUG_MAX_ATTEMPTS = 5


def _generate_slug(name: str) -> str:
    """Slug interno: nombre normalizado (max 33) + '-' + 6 hex aleatorios. Etiqueta sin poder de acceso."""
    return f"{_make_slug(name)[:33].strip('-') or 'project'}-{secrets.token_hex(3)}"


@router.get("/branding")
async def get_public_branding(
    api_key: Optional[str] = None,
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    """
    Endpoint publico: retorna el logo_url, el nombre y la etiqueta del boton de chat (`button_label`, b32) y su posicion por defecto (`position`, b33) y el titulo del inicio por idioma (`home_title`, b36) y el tema por defecto (`theme`, b37) y el estilo por defecto del boton (`button_style`, b38) del
    proyecto. Se usa en LoginView/RegisterView y en el boton flotante antes de autenticarse.
    b39: acepta la clave publica del proyecto en el parametro `api_key` (el mismo que usan /projects/verify y
    /projects/maintenance-status). Con una clave valida devuelve SOLO la marca de ese proyecto. Con una clave desconocida o de
    un proyecto inactivo devuelve la misma forma vacia (todos los campos null), sin distinguir los casos. Sin clave (widgets
    viejos) conserva el comportamiento anterior pero determinista: el proyecto activo mas antiguo.
    Si no hay proyecto o no hay valor, el campo correspondiente es null.
    """
    if api_key:
        async with db.execute(
            "SELECT name, settings FROM projects WHERE api_key = ? AND is_active = 1",
            (api_key,),
        ) as cur:
            row = await cur.fetchone()
    else:
        async with db.execute(
            "SELECT name, settings FROM projects WHERE is_active = 1 ORDER BY created_at ASC, id ASC LIMIT 1"
        ) as cur:
            row = await cur.fetchone()
    if row is None:
        return {"logo_url": None, "project_name": None, "button_label": None, "position": None, "home_title": None, "theme": None, "button_style": None}
    settings_raw = row["settings"]
    try:
        parsed = json.loads(settings_raw or "{}")
    except (ValueError, TypeError):
        parsed = {}
    value = parsed.get("logo_url")
    logo_url = value if isinstance(value, str) and value else None
    return {
        "logo_url": logo_url,
        "project_name": row["name"],
        "button_label": button_label.public_value(parsed),
        "position": button_position.public_value(parsed),
        "home_title": home_title.public_value(parsed),
        "theme": theme.public_value(parsed),
        "button_style": button_style.public_value(parsed),
    }


@router.get("/health", response_model=HealthResponse)
async def health(request: Request) -> HealthResponse:
    delta = datetime.now(timezone.utc) - request.app.state.started_at
    total = int(delta.total_seconds())
    days, rem = divmod(total, 86400)
    hours, rem = divmod(rem, 3600)
    minutes, seconds = divmod(rem, 60)
    return HealthResponse(
        name=settings.PROJECT_NAME,
        version=settings.API_VERSION,
        author="AzanoRivers",
        status="ok",
        uptime=f"{days}d {hours}h {minutes}m {seconds}s",
        uptime_seconds=total,
    )


@router.post("", response_model=SetupCreateResponse, status_code=201)
async def setup_create(
    body: SetupCreateRequest,
    request: Request,
    db: aiosqlite.Connection = Depends(get_db),
) -> SetupCreateResponse:
    client_ip = resolve_client_ip(request)

    if not check_rate_limit(f"setup:{client_ip}", 3, 86400):
        raise HTTPException(status_code=429, detail="RATE_LIMITED")

    # El hash va ANTES de cualquier consulta de conflicto: correo/usuario repetido y exito gastan el mismo trabajo de
    # bcrypt (sin filtrar por tiempo), igual que el registro.
    hashed = await asyncio.to_thread(hash_password, body.admin_password)

    project_id = str(uuid4())
    api_key = f"sproj_{secrets.token_hex(16)}"
    project_settings = json.dumps({"language": body.language})
    user_id = str(uuid4())
    domain = extract_request_domain(request)

    # El slug lo genera siempre el servidor (nombre normalizado + codigo aleatorio): nunca se acepta del cliente, asi que
    # no hay oraculo de slugs y dos proyectos con el mismo nombre no chocan. Si el codigo choca (indice unico), se
    # reintenta con otro antes de fallar con el error generico.
    inserted = False
    for _attempt in range(SLUG_MAX_ATTEMPTS):
        final_slug = _generate_slug(body.name)
        try:
            await db.execute(
                "INSERT INTO projects (id, name, api_key, slug, settings, domain) VALUES (?, ?, ?, ?, ?, ?)",
                (project_id, body.name, api_key, final_slug, project_settings, domain),
            )
            await db.execute(
                "INSERT INTO users (id, project_id, email, username, password, role) VALUES (?, ?, ?, ?, ?, ?)",
                (user_id, project_id, body.admin_email, body.admin_username, hashed, "admin"),
            )
            await db.commit()
            inserted = True
            break
        except IntegrityError as exc:
            await db.rollback()
            msg = str(exc).lower()
            if "projects.slug" in msg or ("slug" in msg and "email" not in msg and "username" not in msg):
                continue
            # Setup publico: un solo codigo para correo o usuario repetido, sin indicar cual dato choco
            if "email" in msg or "username" in msg:
                raise HTTPException(status_code=PUBLIC_CONFLICT_CODES[DATA_IN_USE], detail=DATA_IN_USE)
            raise HTTPException(status_code=409, detail="INTERNAL_ERROR")
    if not inserted:
        raise HTTPException(status_code=PUBLIC_CONFLICT_CODES[DATA_IN_USE], detail=DATA_IN_USE)

    # Procesar logo (opcional) despues de crear el proyecto para tener su ID
    if body.logo_data:
        try:
            logo_url = await process_logo_data_uri(body.logo_data, project_id)
        except HTTPException:
            # Si falla el procesamiento del logo, no abortamos el setup;
            # el proyecto ya existe. El admin podra subirlo despues.
            logger.warning("No se pudo procesar logo en setup para proyecto %s", project_id)
            logo_url = None
        if logo_url:
            try:
                merged = json.loads(project_settings)
                merged["logo_url"] = logo_url
                await db.execute(
                    "UPDATE projects SET settings = ? WHERE id = ?",
                    (json.dumps(merged), project_id),
                )
                await db.commit()
            except Exception:
                logger.warning("No se pudo guardar logo_url en setup para %s", project_id)

    asyncio.create_task(
        send_user_welcome(
            email=body.admin_email,
            username=body.admin_username,
            password=body.admin_password,
            project_name=body.name,
        )
    )

    return SetupCreateResponse(
        api_key=api_key,
        project_id=project_id,
        admin={"user_id": user_id, "username": body.admin_username},
    )
