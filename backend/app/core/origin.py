"""
Sitio de origen normalizado y ligadura de la cookie de refresh a ese sitio (b41).

La cookie `refresh_token` (HttpOnly, SameSite=None) viaja con las peticiones de cualquier sitio que use `credentials: 'include'`.
Para que otro sitio no pueda leer un access token nuevo con la cookie de un visitante, el JWT de refresh lleva el claim `org`:
el origen normalizado (`esquema://host[:puerto]`) de la peticion que inicio la sesion. Al usar la cookie, una peticion de
navegador (con `Origin`) solo se acepta si su origen normalizado es IGUAL al del claim. Un navegador siempre manda `Origin` en
una peticion entre sitios cuya respuesta pueda leerse, y la pagina no puede quitarlo ni falsificarlo.

Los helpers son puros y no lanzan: devuelven `None` o `False` y el llamador decide como responder.
"""
import ipaddress
import re
from typing import Any, Optional

CLAIM = "org"
_MAX_LEN = 300
_DEFAULT_PORTS = {"http": 80, "https": 443}
_ORIGIN_RE = re.compile(
    r"(?P<scheme>https?)://"
    r"(?P<host>\[[0-9a-f:.]+\]|[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?)"
    r"(?::(?P<port>[0-9]{1,5}))?"
    r"/?"
)


def normalize_origin(value: Any) -> Optional[str]:
    """
    Del encabezado `Origin` devuelve `esquema://host[:puerto]` en minusculas, sin barra final ni ruta, sin el puerto por
    defecto (80 en http, 443 en https). Solo `http` y `https`. `None` para vacio, `"null"`, otros esquemas, texto raro o con
    ruta, consulta, fragmento o usuario. Los espacios exteriores se ignoran.
    """
    if not isinstance(value, str):
        return None
    text = value.strip().lower()
    if not text or len(text) > _MAX_LEN:
        return None
    match = _ORIGIN_RE.fullmatch(text)
    if match is None:
        return None
    scheme = match.group("scheme")
    host = match.group("host")
    if host.startswith("["):
        try:
            host = "[" + ipaddress.IPv6Address(host[1:-1]).compressed + "]"
        except ValueError:
            return None
    port_text = match.group("port")
    if port_text is None:
        return "%s://%s" % (scheme, host)
    port = int(port_text)
    if port < 1 or port > 65535:
        return None
    if port == _DEFAULT_PORTS[scheme]:
        return "%s://%s" % (scheme, host)
    return "%s://%s:%d" % (scheme, host, port)


def refresh_claims(request_origin: Optional[str]) -> dict:
    """Claims extra del JWT de refresh al iniciar sesion: `{"org": origen}` o `{}` si la peticion no trae un origen valido."""
    origin = normalize_origin(request_origin)
    return {CLAIM: origin} if origin else {}


def cookie_origin_allowed(token_org: Any, request_origin: Optional[str]) -> bool:
    """
    Decide si una peticion con la cookie de refresh puede usarla. `request_origin` es el encabezado `Origin` crudo o `None`
    si la peticion no lo trae.
    - Sin encabezado `Origin` (cliente que no es navegador, o lectura del mismo origen): se permite.
    - Con encabezado: el token debe llevar `org` y ser IGUAL al origen normalizado de la peticion. Sin `org`, distinto o
      un origen no normalizable (`null`, vacio, texto raro): se rechaza.
    """
    if request_origin is None:
        return True
    current = normalize_origin(request_origin)
    if current is None:
        return False
    if not isinstance(token_org, str) or not token_org:
        return False
    return token_org == current
