from typing import Optional

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

import aiosqlite

from app.core.auth import decode_token
from app.core.bans import is_banned_agent
from app.core import maintenance
from app.database import get_db

_bearer = HTTPBearer(auto_error=False)


async def get_current_token(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer),
) -> dict:
    if credentials is None:
        raise HTTPException(status_code=401, detail="AUTH_MISSING_TOKEN")
    return decode_token(credentials.credentials)


async def _resolve_scope(token_payload: dict, db: aiosqlite.Connection, check_maintenance: bool = True) -> dict:
    user_id: str = token_payload.get("sub", "")
    project_id: str = token_payload.get("project_id", "")
    role: str = token_payload.get("role", "")

    async with db.execute(
        "SELECT id, name, maintenance_enabled, maintenance_message, sessions_valid_after"
        " FROM projects WHERE id = ? AND is_active = 1",
        (project_id,),
    ) as cursor:
        project_row = await cursor.fetchone()

    if project_row is None:
        raise HTTPException(status_code=403, detail="FORBIDDEN")

    # b27: mantenimiento (503) y sesiones vencidas por el corte del proyecto (401). El admin nunca se ve afectado
    block = maintenance.evaluate(
        maintenance.state_from_row(project_row), role, token_payload.get("iat"), check_maintenance
    )
    if block is not None:
        raise block.to_http_exception()

    async with db.execute(
        "SELECT id FROM users WHERE id = ? AND project_id = ? AND is_active = 1",
        (user_id, project_id),
    ) as cursor:
        user_row = await cursor.fetchone()

    if user_row is None:
        raise HTTPException(status_code=403, detail="FORBIDDEN")

    return {"project": {"id": project_row["id"], "name": project_row["name"]}, "user_id": user_id, "role": role}


async def get_scoped_project(
    token_payload: dict = Depends(get_current_token),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    """Guarda comun de REST: proyecto y usuario activos. Un agente bloqueado no puede hacer nada (403 USER_BANNED)."""
    scoped = await _resolve_scope(token_payload, db)
    if await is_banned_agent(db, scoped["project"]["id"], scoped["user_id"], scoped["role"]):
        raise HTTPException(status_code=403, detail="USER_BANNED")
    return scoped


async def get_scoped_project_even_if_banned(
    token_payload: dict = Depends(get_current_token),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    """
    Igual que get_scoped_project pero sin bloquear a un agente bloqueado ni responder 503 por mantenimiento. Solo para
    verificar la sesion (/auth/me): si esa llamada fallara con 403 el cliente cerraria la sesion en vez de mostrarle que su
    cuenta esta bloqueada, y con 503 no podria mostrar la pagina de mantenimiento. Una sesion vencida por el corte de
    sesiones (iat anterior a sessions_valid_after) sigue respondiendo 401.
    """
    return await _resolve_scope(token_payload, db, check_maintenance=False)


def require_role(*roles: str):
    async def _guard(
        scoped: dict = Depends(get_scoped_project),
    ) -> dict:
        if scoped["role"] not in roles:
            raise HTTPException(status_code=403, detail="FORBIDDEN")
        return scoped

    return _guard


require_admin = Depends(require_role("admin"))
require_agent_or_admin = Depends(require_role("agent", "admin"))
require_any = Depends(get_scoped_project)
