"""
IP real del cliente (helper unico, b21 correccion M1).

Las cabeceras `CF-Connecting-IP` y `X-Forwarded-For` solo se creen si la conexion TCP llega de un proxy de confianza
(`TRUSTED_PROXY_CIDRS`, por defecto loopback y rangos privados, porque Nginx corre en el mismo host). Si el socket NO es de
un proxy de confianza, las cabeceras las puede escribir cualquiera y se ignoran: se usa la IP del socket.

Supuesto de red en produccion: Cloudflare -> Nginx (mismo host) -> backend en 127.0.0.1:8001. Para que `CF-Connecting-IP`
sea confiable el origen debe aceptar solo rangos de Cloudflare (ver README, "Network assumption").
"""
import ipaddress
from functools import lru_cache
from typing import Optional, Tuple

from fastapi import Request

from app.config import settings

DEFAULT_TRUSTED_PROXY_CIDRS = "127.0.0.0/8,::1/128,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,fc00::/7"

UNKNOWN_IP = "unknown"


def normalize_ip(value: str) -> Optional[str]:
    """IP en forma canonica (IPv4 mapeada en IPv6 se reduce a IPv4), o None si no es una IP valida."""
    try:
        addr = ipaddress.ip_address(value.strip())
    except ValueError:
        return None
    mapped = getattr(addr, "ipv4_mapped", None)
    if mapped is not None:
        addr = mapped
    return str(addr)


@lru_cache(maxsize=8)
def _parse_networks(raw: str) -> Tuple[ipaddress._BaseNetwork, ...]:
    networks = []
    for part in raw.split(","):
        part = part.strip()
        if not part:
            continue
        try:
            networks.append(ipaddress.ip_network(part, strict=False))
        except ValueError:
            continue  # entrada invalida: se ignora (nunca amplia la confianza)
    return tuple(networks)


def trusted_networks() -> Tuple[ipaddress._BaseNetwork, ...]:
    raw = (settings.TRUSTED_PROXY_CIDRS or "").strip() or DEFAULT_TRUSTED_PROXY_CIDRS
    return _parse_networks(raw)


def is_trusted_proxy(peer: Optional[str]) -> bool:
    if not peer:
        return False
    norm = normalize_ip(peer)
    if norm is None:
        return False
    addr = ipaddress.ip_address(norm)
    return any(addr.version == net.version and addr in net for net in trusted_networks())


def _pick_ip(peer: str, cf_connecting_ip: str, forwarded_for: str) -> str:
    if is_trusted_proxy(peer):
        candidates = [cf_connecting_ip, forwarded_for.split(",")[0], peer]
    else:
        candidates = [peer]
    for candidate in candidates:
        norm = normalize_ip(candidate) if candidate else None
        if norm is not None:
            return norm
    return UNKNOWN_IP


def client_ip(request: Request) -> str:
    """IP del cliente, normalizada. Cabeceras de proxy solo si el socket es de un proxy de confianza."""
    peer = request.client.host if request.client else ""
    return _pick_ip(peer, request.headers.get("CF-Connecting-IP", ""), request.headers.get("X-Forwarded-For", ""))


def client_ip_from_environ(environ: dict) -> str:
    """Igual que `client_ip` para el handshake de Socket.IO (environ ASGI): mismas reglas de confianza en el proxy."""
    scope = environ.get("asgi.scope") if isinstance(environ, dict) else None
    client = scope.get("client") if isinstance(scope, dict) else None
    peer = str(client[0]) if client else str(environ.get("REMOTE_ADDR", "")) if isinstance(environ, dict) else ""
    return _pick_ip(peer, str(environ.get("HTTP_CF_CONNECTING_IP", "")), str(environ.get("HTTP_X_FORWARDED_FOR", "")))
