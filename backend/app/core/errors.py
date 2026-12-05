import logging
from typing import Any, Dict, Optional

from fastapi import Request, HTTPException
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError

logger = logging.getLogger("suportum")


# Codigos publicos de conflicto cuya semantica es deliberadamente generica (sin pistas). DATA_IN_USE: el registro
# publico (POST /auth/register) no indica si chocaron email o usuario. El admin (api/v1/users.py) conserva
# EMAIL_TAKEN / USERNAME_TAKEN porque ahi el detalle es util y la ruta exige rol admin.
DATA_IN_USE = "DATA_IN_USE"
PUBLIC_CONFLICT_CODES = {DATA_IN_USE: 409}


# b21: codigos del ingreso de ordenes server a server y de la gestion de claves de servidor.
SERVER_KEY_IN_BROWSER = "SERVER_KEY_IN_BROWSER"    # 403: la peticion trae Origin (la clave sk_ no se usa en un navegador)
IP_NOT_ALLOWED = "IP_NOT_ALLOWED"                  # 403: la IP no esta en la lista permitida de la clave
PAYMENT_NOT_CONFIRMED = "PAYMENT_NOT_CONFIRMED"    # 422: payment.status distinto de "paid"
IDEMPOTENCY_CONFLICT = "IDEMPOTENCY_CONFLICT"      # 409: misma Idempotency-Key con otro cuerpo
LIMIT_REACHED = "LIMIT_REACHED"                    # 409: maximo de claves de servidor activas por proyecto


def error_response(
    code: str, status: int, headers: Optional[Dict[str, str]] = None, extra: Optional[Dict[str, Any]] = None
) -> JSONResponse:
    """
    Solo envía el código de error. El frontend resuelve el mensaje via i18n. `headers` solo para Retry-After. `extra`
    agrega datos propios del codigo (por ejemplo `supported` en CURRENCY_NOT_SUPPORTED); nunca texto de error.
    """
    error: Dict[str, Any] = {"code": code}
    if extra:
        error.update(extra)
    return JSONResponse(
        status_code=status,
        content={"error": error},
        headers=headers,
    )


async def http_exception_handler(request: Request, exc: HTTPException) -> JSONResponse:
    CODE_MAP = {401: "AUTH_TOKEN_INVALID", 403: "FORBIDDEN", 404: "NOT_FOUND", 429: "RATE_LIMITED"}
    detail = exc.detail
    inner = detail.get("error") if isinstance(detail, dict) else None
    nested = inner.get("code") if isinstance(inner, dict) else None
    if isinstance(detail, str) and detail.isupper() and "_" in detail:
        code = detail
    elif isinstance(nested, str) and nested.isupper():
        # Forma `{"error": {"code": ...}}` (la usa la subida de imagenes): el codigo llega tal cual al cliente
        code = nested
    else:
        code = CODE_MAP.get(exc.status_code, "INTERNAL_ERROR")
    retry_after = (exc.headers or {}).get("Retry-After")
    extra: Optional[Dict[str, Any]] = None
    if code == "MAINTENANCE" and isinstance(inner, dict):
        # b27: el texto opcional que escribio el admin para la pagina de mantenimiento (dato del proyecto, no un mensaje de error)
        text = inner.get("message")
        extra = {"message": text if isinstance(text, str) else None}
    return error_response(code, exc.status_code, {"Retry-After": retry_after} if retry_after else None, extra)


async def validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    return error_response("VALIDATION_ERROR", 400)


async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    # Solo el path: el query string puede llevar datos del comprador (GET /orders?q=<id de pago>)
    logger.exception("Unhandled exception: %s %s", request.method, request.url.path)
    return error_response("INTERNAL_ERROR", 500)
