"""
CORS: el preflight de las rutas que envian Idempotency-Key debe permitir esa cabecera.
El preflight lo responde el middleware sin tocar la base de datos.
"""
import pytest
from httpx import ASGITransport, AsyncClient

from app.main import socket_app

pytestmark = pytest.mark.asyncio

ORIGIN = "http://localhost:5173"
REQ_HEADERS = "idempotency-key,authorization,content-type"


async def _preflight(path: str):
    async with AsyncClient(transport=ASGITransport(app=socket_app), base_url="http://test") as ac:
        return await ac.options(path, headers={
            "Origin": ORIGIN,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": REQ_HEADERS,
        })


@pytest.mark.parametrize("path", ["/api/v1/wallet/transfer", "/api/v1/orders/x/payment"])
async def test_preflight_allows_idempotency_key(path):
    res = await _preflight(path)
    assert res.status_code == 204
    assert res.headers["access-control-allow-origin"] == ORIGIN
    allowed = [h.strip().lower() for h in res.headers["access-control-allow-headers"].split(",")]
    assert "idempotency-key" in allowed
    assert "*" not in allowed


async def test_intake_endpoint_still_gets_no_cors():
    res = await _preflight("/api/v1/integrations/orders")
    assert "access-control-allow-origin" not in res.headers
    assert "access-control-allow-headers" not in res.headers
