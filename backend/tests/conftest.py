"""
Fixtures compartidas. El estado en memoria del registro seguro (captcha, limites, circuito, eventos agregados) y los
temporizadores de sesion del socket se reinician antes de cada test para que no se filtren entre pruebas.
"""
import pytest

from app.core import captcha, rate_limit, security_events, signup_guard
from app.sockets import auth_guard


def _drop_session_timers() -> None:
    """Cancela y olvida los temporizadores de `auth_guard` (cada test tiene su propio event loop)."""
    for registry in (auth_guard._grace_tasks, auth_guard._expiry_tasks):
        for task in list(registry.values()):
            try:
                if not task.done():
                    task.cancel()
            except RuntimeError:
                pass  # el loop de un test anterior ya se cerro: la tarea no puede ejecutarse mas
        registry.clear()


@pytest.fixture(autouse=True)
def _reset_signup_state():
    captcha.reset()
    rate_limit._buckets.clear()
    signup_guard.reset()
    security_events.reset()
    _drop_session_timers()
    yield
    _drop_session_timers()
