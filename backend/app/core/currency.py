"""
Monedas aceptadas por el chat (b28): lista cerrada, constante unica del backend. Cada moneda con sus decimales (unidades menores:
el dinero siempre viaja como entero). CLP y COP no tienen decimales. Mantener alineada con `frontend/.../lib/money.ts`.

Nunca se guarda un saldo, una orden pagada ni un movimiento en una moneda fuera de esta lista. Sin conversion entre monedas.
"""
from typing import Any, Dict, List

from fastapi.responses import JSONResponse

DEFAULT_CURRENCY = "USD"

# codigo -> decimales (el orden de insercion es el orden en que se publica la lista)
CURRENCY_DECIMALS: Dict[str, int] = {
    "USD": 2,
    "EUR": 2,
    "GBP": 2,
    "MXN": 2,
    "COP": 0,
    "CAD": 2,
    "AUD": 2,
    "BRL": 2,
    "ARS": 2,
    "CLP": 0,
    "PEN": 2,
}

CODE_NOT_SUPPORTED = "CURRENCY_NOT_SUPPORTED"


def supported_currencies() -> List[str]:
    return list(CURRENCY_DECIMALS)


def is_supported(value: Any) -> bool:
    """True solo para un codigo exacto de la lista (mayusculas, sin espacios)."""
    return isinstance(value, str) and value in CURRENCY_DECIMALS


def not_supported_response() -> JSONResponse:
    """422 CURRENCY_NOT_SUPPORTED con la lista aceptada (el cliente la muestra). Sin campo `message`."""
    return JSONResponse(
        status_code=422,
        content={"error": {"code": CODE_NOT_SUPPORTED, "supported": supported_currencies()}},
    )
