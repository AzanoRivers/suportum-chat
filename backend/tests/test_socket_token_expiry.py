"""
Control de expiracion del token en un socket abierto (sockets/auth_guard.py + auth:refresh en events.py).

Cubre: evento con token vencido rechazado, refresh valido que restablece, refresh invalido, refresh de otro usuario o
proyecto, desconexion tras la gracia y ausencia de temporizadores huerfanos.
"""
import asyncio
from typing import Any, Dict, List, Optional

import pytest
import pytest_asyncio

import app.sockets.auth_guard as guard
import app.sockets.events as events
from app.config import settings
from app.core.auth import create_access_token, decode_token

NS = "/key123"
SID = "sid1"


class FakeSio:
    def __init__(self, session: Optional[dict]) -> None:
        self.session = session
        self.emitted: List[Any] = []
        self.disconnected: List[Any] = []

    async def get_session(self, sid: str, namespace: Optional[str] = None) -> Optional[dict]:
        return self.session

    async def save_session(self, sid: str, session: dict, namespace: Optional[str] = None) -> None:
        self.session = session

    async def emit(self, event: str, data: Any, **kwargs: Any) -> None:
        self.emitted.append((event, data, kwargs))

    async def leave_room(self, sid: str, room: str, namespace: Optional[str] = None) -> None:
        pass

    async def disconnect(self, sid: str, namespace: Optional[str] = None) -> None:
        self.disconnected.append((sid, namespace))


def _token(sub: str = "u1", project: str = "p1", minutes: int = 15) -> str:
    return create_access_token({"sub": sub, "project_id": project, "role": "client"}, minutes)


def _session(exp: float) -> Dict[str, Any]:
    return {"user_id": "u1", "project_id": "p1", "role": "client", "namespace": NS, "exp": exp, "rooms": []}


@pytest_asyncio.fixture
async def fake(monkeypatch):
    fake_sio = FakeSio(_session(100.0))
    monkeypatch.setattr(events, "sio", fake_sio)
    monkeypatch.setattr(guard, "sio", fake_sio)
    monkeypatch.setattr(guard, "_now", lambda: 1000.0)  # token vencido por defecto (exp=100)
    monkeypatch.setattr(settings, "SOCKET_AUTH_GRACE_SECONDS", 0.05)
    yield fake_sio
    for key in list(guard._grace_tasks):
        guard.cancel_grace(*key)
    await asyncio.sleep(0)


def _errors(fake_sio: FakeSio) -> list:
    return [d for ev, d, _ in fake_sio.emitted if ev == "error"]


async def test_expired_event_is_rejected_without_processing(fake):
    await events.on_message_send(NS, SID, {"room_id": "general", "content": "hola", "content_type": "text"})
    assert _errors(fake) == [{"code": "AUTH_TOKEN_EXPIRED", "event": "message:send"}]
    assert [e for e, _, _ in fake.emitted if e != "error"] == []
    assert guard.pending_grace_count() == 1


async def test_valid_exp_is_processed(fake, monkeypatch):
    monkeypatch.setattr(guard, "_now", lambda: 50.0)
    await events.on_room_leave(NS, SID, {"room_id": "general"})
    assert _errors(fake) == []
    assert guard.pending_grace_count() == 0


async def test_all_incoming_events_are_guarded(fake):
    calls = [
        (events.on_room_join, {"room_id": "general"}),
        (events.on_message_load_more, {"room_id": "general", "before_id": "x"}),
        (events.on_room_leave, {"room_id": "general"}),
        (events.on_ban_state, {}),
        (events.on_typing_start, {"room_id": "general"}),
        (events.on_typing_stop, {"room_id": "general"}),
        (events.on_direct_open, {"target_user_id": "u2"}),
        (events.on_message_delete, {"message_id": "m", "room_id": "r"}),
    ]
    for handler, data in calls:
        await handler(NS, SID, data)
    assert len(_errors(fake)) == len(calls)
    assert all(e["code"] == "AUTH_TOKEN_EXPIRED" for e in _errors(fake))
    assert guard.pending_grace_count() == 1


async def test_valid_refresh_restores_and_cancels_timer(fake, monkeypatch):
    await events.on_room_leave(NS, SID, {"room_id": "general"})
    assert guard.pending_grace_count() == 1

    new_token = _token()
    ack = await events.on_auth_refresh(NS, SID, {"token": new_token})
    assert ack == {"ok": True}
    assert fake.session["exp"] == decode_token(new_token)["exp"]
    assert guard.pending_grace_count() == 0

    monkeypatch.setattr(guard, "_now", lambda: float(decode_token(new_token)["exp"]) - 60)
    fake.emitted.clear()
    await events.on_room_leave(NS, SID, {"room_id": "general"})
    assert _errors(fake) == []


async def test_invalid_refresh_keeps_timer(fake):
    await events.on_room_leave(NS, SID, {"room_id": "general"})
    assert await events.on_auth_refresh(NS, SID, {"token": "basura"}) == {"ok": False, "code": "AUTH_TOKEN_INVALID"}
    assert await events.on_auth_refresh(NS, SID, {}) == {"ok": False, "code": "VALIDATION_ERROR"}
    assert await events.on_auth_refresh(NS, SID, None) == {"ok": False, "code": "VALIDATION_ERROR"}
    assert fake.session["exp"] == 100.0
    assert guard.pending_grace_count() == 1


async def test_refresh_with_expired_token_is_rejected(fake):
    old = create_access_token({"sub": "u1", "project_id": "p1", "role": "client"}, -1)
    ack = await events.on_auth_refresh(NS, SID, {"token": old})
    assert ack == {"ok": False, "code": "AUTH_TOKEN_EXPIRED"}


async def test_refresh_from_other_user_or_project_is_rejected(fake):
    await events.on_room_leave(NS, SID, {"room_id": "general"})
    assert await events.on_auth_refresh(NS, SID, {"token": _token(sub="u2")}) == {"ok": False, "code": "FORBIDDEN"}
    assert await events.on_auth_refresh(NS, SID, {"token": _token(project="p2")}) == {"ok": False, "code": "FORBIDDEN"}
    assert fake.session["exp"] == 100.0
    assert fake.session["user_id"] == "u1"
    assert guard.pending_grace_count() == 1


async def test_disconnect_after_grace_without_valid_token(fake):
    await events.on_room_leave(NS, SID, {"room_id": "general"})
    await asyncio.sleep(0.2)
    assert fake.disconnected == [(SID, NS)]
    assert guard.pending_grace_count() == 0


async def test_valid_refresh_within_grace_prevents_disconnect(fake):
    await events.on_room_leave(NS, SID, {"room_id": "general"})
    await events.on_auth_refresh(NS, SID, {"token": _token()})
    await asyncio.sleep(0.2)
    assert fake.disconnected == []


async def test_repeated_rejections_do_not_stack_timers(fake):
    for _ in range(5):
        await events.on_room_leave(NS, SID, {"room_id": "general"})
    assert guard.pending_grace_count() == 1


async def test_disconnect_clears_timer(fake):
    await events.on_room_leave(NS, SID, {"room_id": "general"})
    assert guard.pending_grace_count() == 1
    fake.session = None  # evita la rama que consulta la base de datos en on_disconnect
    await events.on_disconnect(NS, SID)
    assert guard.pending_grace_count() == 0
    await asyncio.sleep(0.2)
    assert fake.disconnected == []
