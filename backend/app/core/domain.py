"""
Extraccion del dominio (hostname) del origen de un request HTTP.

Se usa para bindear cada proyecto al primer dominio desde el que se usa su
api_key, y para detectar el uso de una key copiada desde otro sitio.
"""
from typing import Any, Optional
from urllib.parse import urlparse

import aiosqlite
from fastapi import Request

from app.core import security_events


def extract_request_domain(request: Request) -> Optional[str]:
    """
    Extrae el hostname (sin protocolo ni puerto) del header Origin o, si no
    esta presente, del header Referer. Nunca usa el header Host, ya que ese
    es el host del backend, no el del sitio que embebe el widget.

    Retorna None si no hay ninguno de los dos headers, o si el valor no se
    puede parsear a un hostname valido. El llamador debe tratar None como
    "dominio no resoluble" (fail closed), nunca asumir que equivale a un
    match valido.
    """
    origin = request.headers.get("origin") or request.headers.get("referer")
    return _hostname(origin)


def _hostname(value: Optional[str]) -> Optional[str]:
    if not value:
        return None
    try:
        return urlparse(value).hostname
    except ValueError:
        return None


def extract_environ_domain(environ: Any) -> Optional[str]:
    """Igual que `extract_request_domain` para el handshake de Socket.IO (environ ASGI: HTTP_ORIGIN y HTTP_REFERER)."""
    if not isinstance(environ, dict):
        return None
    return _hostname(str(environ.get("HTTP_ORIGIN") or environ.get("HTTP_REFERER") or ""))


def domain_enforced(project: dict) -> bool:
    """True si el proyecto valida y enlaza dominio (enforce_domain != 0). Ausente o NULL cuenta como estricto."""
    value = project.get("enforce_domain", 1)
    return value is None or bool(value)


def domain_allowed(project: dict, request_domain: Optional[str]) -> bool:
    """
    Punto UNICO de decision de dominio. Con enforce_domain = 0 solo importa la api_key: se acepta cualquier origen,
    incluso sin Origin/Referer. Con enforce_domain = 1 (defecto): el proyecto debe tener dominio enlazado y coincidir
    (fail closed si el request no trae dominio). El bind del primer dominio lo hace /projects/verify, solo si se exige.
    """
    if not domain_enforced(project):
        return True
    bound = project.get("domain")
    return request_domain is not None and bound is not None and bound == request_domain


async def enforce_project_domain(
    db: aiosqlite.Connection,
    project: dict,
    request_domain: Optional[str],
    ip: Optional[str],
    surface: str,
) -> bool:
    """
    Validacion de dominio de las superficies que resuelven el proyecto por `api_key` (login, registro y handshake de sockets).
    Usa `domain_allowed` (la misma decision que `/projects/verify`). True: seguir. False: el llamador rechaza con la MISMA respuesta
    que una `api_key` invalida, sin distinguir el motivo hacia afuera. Nunca enlaza `domain` (solo `/projects/verify` y `/setup`).

    Un rechazo registra un evento agregado `domain_mismatch` por (IP, superficie) y hora. Guarda el id del proyecto y la superficie,
    JAMAS el dominio recibido (lo controla quien llama).
    """
    if domain_allowed(project, request_domain):
        return True
    await security_events.record_aggregated(
        db, security_events.KIND_DOMAIN_MISMATCH, ip, surface, {"project_id": project.get("id")}
    )
    return False
