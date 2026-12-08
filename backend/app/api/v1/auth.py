import asyncio
import json
import logging
from typing import Any, Dict, Optional, Union
from uuid import uuid4
from sqlite3 import IntegrityError

import aiosqlite
from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse

from app.config import settings
from app.core.auth import (
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_password,
    refresh_cookie_max_age,
    verify_dummy_password,
    verify_password,
)
from app.core.errors import error_response
from app.core.guards import get_scoped_project, get_scoped_project_even_if_banned
from app.core import captcha, maintenance, signup_guard, theme
from app.core import origin as origin_binding
from app.core import security_events
from app.core.client_ip import client_ip as resolve_client_ip
from app.core.domain import enforce_project_domain, extract_request_domain
from app.core.rate_limit import check_rate_limit, is_rate_limited, record_attempt
from app.database import get_db
from app.models.auth import LoginRequest, LoginResponse, MePreferences, MeResponse, PreferencesResponse, RegisterRequest, SessionResponse

logger = logging.getLogger("suportum.auth")

router = APIRouter()

# La cookie de refresh se envia a todo /api/v1/auth (refresh y session). Antes el path era solo /refresh.
_COOKIE_PATH = "/api/v1/auth"
_LEGACY_COOKIE_PATH = "/api/v1/auth/refresh"


def _set_refresh_cookie(response: Response, token: str) -> None:
    """Fija la cookie de refresh con max_age igual a la vida del JWT y limpia la del path antiguo si existiera."""
    response.delete_cookie(
        key="refresh_token", path=_LEGACY_COOKIE_PATH, httponly=True, secure=True, samesite="none"
    )
    response.set_cookie(
        key="refresh_token",
        value=token,
        httponly=True,
        secure=True,
        samesite="none",
        max_age=refresh_cookie_max_age(),
        path=_COOKIE_PATH,
    )


def _extract_client_ip(request: Request) -> str:
    """IP real del cliente: cabeceras de proxy solo si el socket es de un proxy de confianza (core/client_ip.py)."""
    return resolve_client_ip(request)


async def _resolve_project(api_key: str, db: aiosqlite.Connection, request: Request, surface: str) -> str:
    """
    Devuelve project_id dado un api_key, o lanza 401. Con `enforce_domain = 1` el dominio del request tambien debe ser el del
    proyecto (core/domain.py): un dominio distinto, la falta de Origin y Referer y una `api_key` invalida dan el MISMO 401.
    """
    async with db.execute(
        "SELECT id, domain, enforce_domain FROM projects WHERE api_key = ? AND is_active = 1",
        (api_key,),
    ) as cur:
        row = await cur.fetchone()
    if not row:
        raise HTTPException(status_code=401, detail="AUTH_INVALID_CREDENTIALS")
    project = {"id": row["id"], "domain": row["domain"], "enforce_domain": row["enforce_domain"]}
    if not await enforce_project_domain(db, project, extract_request_domain(request), _extract_client_ip(request), surface):
        raise HTTPException(status_code=401, detail="AUTH_INVALID_CREDENTIALS")
    return project["id"]


@router.post("/login", response_model=LoginResponse)
async def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    db: aiosqlite.Connection = Depends(get_db),
) -> LoginResponse:
    client_ip = _extract_client_ip(request)
    if not check_rate_limit(
        f"login_ip:{client_ip}",
        settings.LOGIN_IP_RATE_LIMIT_MAX,
        settings.LOGIN_IP_RATE_LIMIT_WINDOW,
    ):
        raise HTTPException(status_code=429, detail="RATE_LIMITED")

    project_id = await _resolve_project(body.api_key, db, request, "login")

    email_key = body.email.lower()
    account_key = f"login:{project_id}:{email_key}"
    if is_rate_limited(
        account_key,
        settings.LOGIN_RATE_LIMIT_MAX,
        settings.LOGIN_RATE_LIMIT_WINDOW,
    ):
        raise HTTPException(status_code=429, detail="RATE_LIMITED")

    async with db.execute(
        "SELECT id, password, role FROM users WHERE email = ? AND project_id = ? AND is_active = 1",
        (body.email, project_id),
    ) as cursor:
        user = await cursor.fetchone()

    # Usuario inexistente, inactivo o contrasena erronea: mismo trabajo de bcrypt y misma respuesta (sin enumeracion)
    if user is None:
        verify_dummy_password(body.password)
        valid = False
    else:
        valid = verify_password(body.password, user["password"])

    # b27: credenciales invalidas dan siempre el error normal (sin 503 ni pistas). Con credenciales validas y el proyecto en
    # mantenimiento, un rol que no es admin recibe 503 MAINTENANCE y NO se emite ningun token. El admin entra normal.
    if not valid:
        record_attempt(account_key)
        raise HTTPException(status_code=401, detail="AUTH_INVALID_CREDENTIALS")
    if user["role"] != maintenance.ADMIN_ROLE:
        state = await maintenance.get_state(db, project_id)
        if state is not None and state.enabled:
            raise maintenance.Block(maintenance.CODE_MAINTENANCE, 503, state.message).to_http_exception()

    payload = {
        "sub": user["id"],
        "project_id": project_id,
        "role": user["role"],
    }
    access_token = create_access_token(payload, settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    # b41: el refresh queda ligado al sitio donde se inicio la sesion (sin `org` si la peticion no trae un Origin valido)
    refresh_token = create_refresh_token({**payload, **origin_binding.refresh_claims(request.headers.get("origin"))})

    _set_refresh_cookie(response, refresh_token)

    return LoginResponse(
        access_token=access_token,
        role=user["role"],
        user_id=user["id"],
        project_id=project_id,
    )


def _error_json(code: str, status: int, retry_after: Optional[int] = None, captcha_data: Optional[Dict[str, Any]] = None) -> JSONResponse:
    """
    Error de registro. Solo el codigo (mas, en fallos de captcha, el desafio nuevo). Sin mensajes, limites, conteos ni
    cabeceras X-RateLimit-*. `retry_after` ya debe venir en forma gruesa.
    """
    error: Dict[str, Any] = {"code": code}
    if captcha_data is not None:
        error["captcha"] = captcha_data
    headers = {"Retry-After": str(retry_after)} if retry_after is not None else None
    return JSONResponse(status_code=status, content={"error": error}, headers=headers)


def _rate_limited(exact_retry_after: int) -> JSONResponse:
    """Respuesta UNICA de cualquier bloqueo de creacion de cuentas: 429 RATE_LIMITED con Retry-After grueso."""
    return _error_json("RATE_LIMITED", 429, signup_guard.coarse_retry_after(exact_retry_after))


@router.get("/captcha")
async def get_captcha(request: Request) -> JSONResponse:
    """Desafio de dibujo del captcha de registro (ver core/captcha.py). El texto nunca se envia."""
    if not settings.REGISTER_CAPTCHA_ENABLED:
        raise HTTPException(status_code=404, detail="NOT_FOUND")
    client_ip = _extract_client_ip(request)
    wait = captcha.generation_retry_after(client_ip)
    if wait > 0:
        return _rate_limited(wait)
    captcha.register_generation(client_ip)
    return JSONResponse(content=captcha.new_challenge(client_ip), headers={"Cache-Control": "no-store"})


async def _captcha_failure(client_ip: str, db: aiosqlite.Connection, reason: str) -> JSONResponse:
    """Unico error publico de captcha: 400 CAPTCHA_INVALID con un desafio nuevo (el motivo real solo va al log)."""
    logger.warning("register captcha rejected reason=%s", reason)
    captcha.record_fail(client_ip)  # todo fallo cuenta: si no, reenviar ids viejos evadiria el limite
    return _error_json("CAPTCHA_INVALID", 400, captcha_data=captcha.new_challenge(client_ip))


@router.post("/register", response_model=LoginResponse, status_code=201)
async def register(
    body: RegisterRequest,
    request: Request,
    response: Response,
    db: aiosqlite.Connection = Depends(get_db),
) -> Union[LoginResponse, JSONResponse]:
    client_ip = _extract_client_ip(request)

    # 1. Circuito global y limites (baratos), antes del captcha para no gastar desafios
    admission = await signup_guard.admit(db, client_ip)
    if not admission.ok:
        logger.warning("register blocked reason=%s", admission.reason)
        return _rate_limited(admission.retry_after)
    try:
        # 2. Captcha
        if settings.REGISTER_CAPTCHA_ENABLED:
            if captcha.fail_limited(client_ip):
                await signup_guard.record_captcha_abuse(db, client_ip)
                return _rate_limited(captcha.fail_retry_after(client_ip))
            reason = captcha.verify(body.captcha_id, body.captcha_answer)
            if reason is not None:
                return await _captcha_failure(client_ip, db, reason)

        # 3. Validaciones y base de datos
        project_id = await _resolve_project(body.api_key, db, request, "register")

        # b27: todo registro crea un client, y con mantenimiento activo no entra nadie que no sea admin
        reg_state = await maintenance.get_state(db, project_id)
        if reg_state is not None and reg_state.enabled:
            raise maintenance.Block(maintenance.CODE_MAINTENANCE, 503, reg_state.message).to_http_exception()

        # El hash va ANTES del INSERT: exito y conflicto gastan el mismo trabajo (sin filtrar por tiempo)
        hashed = await asyncio.to_thread(hash_password, body.password)
        user_id = str(uuid4())

        try:
            await db.execute(
                "INSERT INTO users (id, project_id, email, username, password, role) VALUES (?, ?, ?, ?, ?, ?)",
                (user_id, project_id, body.email, body.username, hashed, "client"),
            )
            await signup_guard.record_creation(db, client_ip, project_id, user_id)
            await db.commit()
        except IntegrityError as exc:
            await db.rollback()
            msg = str(exc).lower()
            # Registro publico: un solo codigo para email o usuario repetido, sin indicar cual dato choco
            if "email" in msg or "username" in msg:
                raise HTTPException(status_code=409, detail="DATA_IN_USE")
            raise HTTPException(status_code=409, detail="INTERNAL_ERROR")
    finally:
        signup_guard.release(client_ip)

    payload = {"sub": user_id, "project_id": project_id, "role": "client"}
    access_token = create_access_token(payload, settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    # b41: igual que en el login, el refresh queda ligado al sitio donde se creo la cuenta
    refresh_token = create_refresh_token({**payload, **origin_binding.refresh_claims(request.headers.get("origin"))})

    _set_refresh_cookie(response, refresh_token)

    return LoginResponse(
        access_token=access_token,
        role="client",
        user_id=user_id,
        project_id=project_id,
    )


async def _renew_from_cookie(request: Request, db: aiosqlite.Connection) -> LoginResponse:
    """Valida la cookie de refresh y emite un access token nuevo. Lanza HTTPException con el codigo de error."""
    token = request.cookies.get("refresh_token")
    if not token:
        raise HTTPException(status_code=401, detail="AUTH_REFRESH_EXPIRED")

    payload = decode_token(token)

    user_id: str = payload.get("sub", "")
    project_id: str = payload.get("project_id", "")

    # b41: una peticion de navegador (con Origin) solo puede usar la cookie desde el sitio donde se inicio la sesion. Rechazo
    # identico a una cookie ausente o vencida, sin emitir token y sin borrar la cookie del usuario legitimo.
    request_origin: Optional[str] = request.headers.get("origin")
    if not origin_binding.cookie_origin_allowed(payload.get(origin_binding.CLAIM), request_origin):
        await security_events.record_refresh_origin_mismatch(
            db, str(user_id), str(project_id), request_origin, _extract_client_ip(request)
        )
        raise HTTPException(status_code=401, detail="AUTH_REFRESH_EXPIRED")

    async with db.execute(
        "SELECT id, role FROM users WHERE id = ? AND project_id = ? AND is_active = 1",
        (user_id, project_id),
    ) as cursor:
        user = await cursor.fetchone()

    if user is None:
        raise HTTPException(status_code=401, detail="AUTH_TOKEN_INVALID")

    # b27: la renovacion emite un token nuevo, asi que respeta el mantenimiento y el corte de sesiones del proyecto
    block = await maintenance.check_account(db, project_id, user["role"], payload.get("iat"))
    if block is not None:
        raise block.to_http_exception()

    new_payload = {"sub": user_id, "project_id": project_id, "role": user["role"]}
    new_access_token = create_access_token(new_payload, settings.ACCESS_TOKEN_EXPIRE_MINUTES)

    return LoginResponse(
        access_token=new_access_token,
        role=user["role"],
        user_id=user_id,
        project_id=project_id,
    )


@router.post("/refresh", response_model=LoginResponse)
async def refresh(
    request: Request,
    response: Response,
    db: aiosqlite.Connection = Depends(get_db),
) -> LoginResponse:
    return await _renew_from_cookie(request, db)


@router.get("/session", response_model=SessionResponse)
async def session(
    request: Request,
    db: aiosqlite.Connection = Depends(get_db),
) -> SessionResponse:
    """
    Estado de la sesion para el cliente, sin que este calcule nada. Si el access token (Bearer) es valido responde
    sin tocar la base de datos. Si falta, vencio o es invalido intenta renovar con la cookie de refresh (como
    /refresh). Una sesion revocada (SESSIONS_VALID_AFTER) responde 401 AUTH_SESSION_REVOKED sin intentar renovar.
    """
    auth_header: Optional[str] = request.headers.get("Authorization")
    if auth_header and auth_header.lower().startswith("bearer "):
        try:
            payload = decode_token(auth_header[7:].strip())
        except HTTPException as exc:
            if exc.detail == "AUTH_SESSION_REVOKED":
                raise
        else:
            # b27: un no admin con el proyecto en mantenimiento o con el token anterior al corte no tiene sesion valida
            block = await maintenance.check_account(
                db, payload.get("project_id", ""), payload.get("role", ""), payload.get("iat")
            )
            if block is not None:
                raise block.to_http_exception()
            return SessionResponse(
                renewed=False,
                role=payload.get("role", ""),
                user_id=payload.get("sub", ""),
                project_id=payload.get("project_id", ""),
            )

    renewed = await _renew_from_cookie(request, db)
    return SessionResponse(
        renewed=True,
        access_token=renewed.access_token,
        role=renewed.role,
        user_id=renewed.user_id,
        project_id=renewed.project_id,
    )


@router.post("/logout", status_code=204)
async def logout(response: Response) -> None:
    for path in (_COOKIE_PATH, _LEGACY_COOKIE_PATH):
        response.delete_cookie(
            key="refresh_token",
            path=path,
            httponly=True,
            secure=True,
            samesite="none",
        )


@router.get("/me", response_model=MeResponse)
async def me(
    # Verificar la sesion no se bloquea a un agente bloqueado: debe poder ver el aviso de su bloqueo
    scoped: dict = Depends(get_scoped_project_even_if_banned),
    db: aiosqlite.Connection = Depends(get_db),
) -> MeResponse:
    user_id: str = scoped["user_id"]
    project_id: str = scoped["project"]["id"]

    async with db.execute(
        "SELECT username, preferences FROM users WHERE id = ? AND project_id = ?",
        (user_id, project_id),
    ) as cursor:
        user = await cursor.fetchone()

    if user is None:
        raise HTTPException(status_code=404, detail="USER_NOT_FOUND")

    return MeResponse(
        user_id=user_id,
        role=scoped["role"],
        project_id=project_id,
        username=user["username"],
        # b37: preferencias de cuenta; un JSON corrupto o un tema invalido guardado sale como null
        preferences=MePreferences(**theme.preferences_view(user["preferences"])),
    )


PREFERENCES_MAX_PER_MINUTE = 30
PREFERENCES_ALLOWED_KEYS = (theme.SETTINGS_KEY,)


@router.patch("/me/preferences", response_model=PreferencesResponse)
async def update_preferences(
    body: Any = Body(default=None),
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
):
    """
    Guarda las preferencias de cuenta del usuario de la sesion (cualquier rol, nunca otro `user_id`). Hoy solo `theme`: un id de
    la lista cerrada de `core/theme.py` (el obsoleto se guarda como el actual), o `null`/vacio para quitarlo y volver al tema del
    proyecto. Una clave ausente no cambia nada. Tema invalido: 422 THEME_INVALID. Cuerpo que no es objeto o con claves
    desconocidas: 422 VALIDATION_ERROR. Limite por usuario: 30 por minuto (429 RATE_LIMITED con Retry-After). Sin evento de
    seguridad ni de socket (es un gusto visual).
    """
    user_id: str = scoped["user_id"]
    project_id: str = scoped["project"]["id"]

    if not check_rate_limit(f"preferences:{project_id}:{user_id}", PREFERENCES_MAX_PER_MINUTE, 60):
        return error_response("RATE_LIMITED", 429, {"Retry-After": "60"})

    if not isinstance(body, dict) or any(key not in PREFERENCES_ALLOWED_KEYS for key in body):
        return error_response("VALIDATION_ERROR", 422)

    theme_ok = True
    theme_id: Optional[str] = None
    if theme.SETTINGS_KEY in body:
        theme_ok, theme_id = theme.check_for_write(body[theme.SETTINGS_KEY])
        if not theme_ok:
            return error_response(theme.CODE_INVALID, 422)

    async with db.execute(
        "SELECT preferences FROM users WHERE id = ? AND project_id = ?",
        (user_id, project_id),
    ) as cursor:
        row = await cursor.fetchone()
    if row is None:
        return error_response("USER_NOT_FOUND", 404)

    current = theme.parse_preferences(row["preferences"])
    if theme.SETTINGS_KEY in body:
        current = theme.apply_to_settings(current, theme_id)
        await db.execute(
            "UPDATE users SET preferences = ? WHERE id = ? AND project_id = ?",
            (json.dumps(current), user_id, project_id),
        )
        await db.commit()
    return PreferencesResponse(preferences=MePreferences(**theme.preferences_view(current)))
