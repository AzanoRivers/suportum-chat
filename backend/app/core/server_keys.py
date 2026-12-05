"""
Claves de servidor (b21): credencial del BACKEND del comercio para crear ordenes confirmadas por pago.

Nada que viaje por el navegador es un secreto: la api_key publica (`sproj_...`) la ve cualquiera. La clave `sk_live_...`
solo vive en variables de entorno del servidor del comercio. Aqui: generacion, hash, IP real, lista de IPs permitidas y
la dependencia `get_server_key_project` que autentica el ingreso server a server (sin usuario ni JWT).

Defensas (en este orden): tope por IP, cabecera Origin prohibida (un navegador la agrega siempre), busqueda por sha256
con la misma latencia exista o no la clave, lista de IPs permitidas, limite por clave. Todo error es un codigo generico
y nunca distingue clave inexistente, revocada o de un proyecto inactivo. Jamas se registra la clave ni la cabecera.
"""
import hashlib
import hmac
import json
import logging
import re
import secrets
import time
from typing import Dict, List, Optional

import aiosqlite
from fastapi import Depends, HTTPException, Request

from app.core import security_events
from app.core.client_ip import client_ip, normalize_ip as _normalize_ip
from app.core.rate_limit import check_rate_limit, is_rate_limited, record_attempt
from app.database import get_db

logger = logging.getLogger("suportum")

KEY_PREFIX_LITERAL = "sk_live_"
KEY_VISIBLE_PREFIX_LEN = 12
MAX_ACTIVE_KEYS = 5
MAX_ALLOWED_IPS = 20

# Limites (ventana de 60 s)
KEY_RATE_MAX = 60          # peticiones por clave
IP_FAIL_MAX = 20           # intentos fallidos por IP (frena la fuerza bruta de claves)
IP_TOTAL_MAX = 240         # techo de peticiones por IP, validas o no (acota el trabajo de base de datos)
WINDOW_SECONDS = 60
TOUCH_EVERY_SECONDS = 60   # last_used_at se escribe como mucho una vez por minuto por clave

# sk_live_ + token_urlsafe(32) = 43 caracteres base64url
_KEY_RE = re.compile(r"^sk_live_[A-Za-z0-9_-]{20,128}$")

_last_touch: Dict[str, float] = {}


def generate_key() -> str:
    """Clave completa nueva. Se muestra una sola vez al crearla."""
    return KEY_PREFIX_LITERAL + secrets.token_urlsafe(32)


def hash_key(key: str) -> str:
    """sha256 hex de la clave completa. Basta (no es una contrasena humana: ~256 bits de entropia)."""
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def visible_prefix(key: str) -> str:
    return key[:KEY_VISIBLE_PREFIX_LEN]


def normalize_ip_list(values: List[str]) -> Optional[List[str]]:
    """Lista canonica sin duplicados, o None si alguna entrada no es una IP valida (sin rangos en v1)."""
    result: List[str] = []
    for value in values:
        norm = _normalize_ip(value) if isinstance(value, str) else None
        if norm is None:
            return None
        if norm not in result:
            result.append(norm)
    return result


def _fail(status: int, code: str, retry_after: Optional[int] = None) -> HTTPException:
    headers = {"Retry-After": str(retry_after)} if retry_after is not None else None
    return HTTPException(status_code=status, detail=code, headers=headers)


async def get_server_key_project(
    request: Request,
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    """
    Autentica `Authorization: Bearer sk_live_...` y devuelve {"project": {id, name, api_key}, "key_id", "key_prefix"}.
    El proyecto sale SIEMPRE de la clave, nunca del cuerpo ni de la URL.
    """
    ip = client_ip(request)

    if not check_rate_limit("srvkey_ip_all:" + ip, IP_TOTAL_MAX, WINDOW_SECONDS):
        raise _fail(429, "RATE_LIMITED", WINDOW_SECONDS)
    if is_rate_limited("srvkey_fail:" + ip, IP_FAIL_MAX, WINDOW_SECONDS):
        raise _fail(429, "RATE_LIMITED", WINDOW_SECONDS)

    # Un navegador agrega Origin siempre: esta clave jamas debe usarse ahi (uso accidental o pagina maliciosa)
    if request.headers.get("origin") is not None:
        raise _fail(403, "SERVER_KEY_IN_BROWSER")

    header = request.headers.get("authorization", "")
    candidate = header[7:].strip() if header[:7].lower() == "bearer " else ""
    well_formed = bool(_KEY_RE.match(candidate))

    # Siempre se calcula el hash y se consulta, tenga o no formato valido: misma latencia aproximada en todos los casos
    digest = hash_key(candidate)
    async with db.execute(
        "SELECT k.id, k.project_id, k.key_prefix, k.key_hash, k.allowed_ips, p.name AS project_name,"
        "       p.api_key AS project_api_key"
        " FROM project_server_keys k JOIN projects p ON p.id = k.project_id"
        " WHERE k.key_hash = ? AND k.revoked_at IS NULL AND p.is_active = 1",
        (digest,),
    ) as cursor:
        row = await cursor.fetchone()

    if row is None or not well_formed or not hmac.compare_digest(str(row["key_hash"]), digest):
        record_attempt("srvkey_fail:" + ip)
        extra = {"key_prefix": visible_prefix(candidate)} if well_formed else {"key_prefix": None}
        await security_events.record_aggregated(db, security_events.KIND_SERVER_KEY_INVALID, ip, "invalid", extra)
        raise _fail(401, "AUTH_TOKEN_INVALID")

    key_id: str = row["id"]
    project_id: str = row["project_id"]

    allowed_raw: Optional[str] = row["allowed_ips"]
    if allowed_raw:
        try:
            allowed: List[str] = json.loads(allowed_raw)
        except (ValueError, TypeError):
            allowed = []
        if _normalize_ip(ip) not in allowed:
            record_attempt("srvkey_fail:" + ip)
            await security_events.record_aggregated(
                db, security_events.KIND_SERVER_KEY_IP_DENIED, ip, key_id,
                {"key_prefix": row["key_prefix"], "key_id": key_id},
            )
            raise _fail(403, "IP_NOT_ALLOWED")

    if not check_rate_limit("srvkey:" + key_id, KEY_RATE_MAX, WINDOW_SECONDS):
        raise _fail(429, "RATE_LIMITED", WINDOW_SECONDS)

    await _touch_last_used(db, key_id, project_id)

    return {
        "project": {"id": project_id, "name": row["project_name"], "api_key": row["project_api_key"]},
        "key_id": key_id,
        "key_prefix": row["key_prefix"],
    }


async def _touch_last_used(db: aiosqlite.Connection, key_id: str, project_id: str) -> None:
    """Actualiza last_used_at como mucho una vez por minuto por clave. Nunca rompe la peticion."""
    now = time.monotonic()
    last = _last_touch.get(key_id)
    if last is not None and now - last < TOUCH_EVERY_SECONDS:
        return
    try:
        await db.execute(
            "UPDATE project_server_keys SET last_used_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')"
            " WHERE id = ? AND project_id = ?",
            (key_id, project_id),
        )
        await db.commit()
        _last_touch[key_id] = now
    except Exception as exc:
        logger.warning("server key last_used update failed error=%s", type(exc).__name__)
