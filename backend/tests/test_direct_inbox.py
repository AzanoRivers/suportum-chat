"""
Buzon de chats directos (b18), parte REST y de datos.

Cubre:
- POST /direct-chats (abrir u obtener): permisos por rol, idempotencia, 201 y 200, codigos de la maquina.
- GET /direct-chats: lista del usuario sin las ocultas, contraparte, orden, un solo chat por pareja.
- GET /direct-chats/search-users: solo staff, maximo 10, comodines escapados, orden y filtros.
- close, reopen, delete (ocultar) y read: permisos, IDOR (404 a quien no participa), proyecto ajeno, estados.
- validate_room_access y el historial REST: participante, ajeno, admin ajeno, client a un id arbitrario, oculto.
- Subida de imagenes en directos: cerrado, oculto, inactivo, bloqueado, y el efecto en el Buzon.
- Notificaciones: el otro participante, nunca inactivos ni bloqueados.
- Migracion 008 y su backfill, y la purga de chats cerrados.
"""
import os
import time
from pathlib import Path

import aiosqlite
import pytest

import app.core.cleanup as cleanup_module
import app.database as database
from app.core.direct_chats import preview_of, room_id_for
from app.core.notifications import notification_targets
from app.sockets.rooms import room_denial_code, validate_room_access
from app.database import get_db as real_get_db
from direct_world import PROJECT, api, as_user, png_bytes, world  # noqa: F401  (fixtures)
from test_migrations import MIGRATIONS_DIR

UUID_LIKE = "0b1c2d3e-0000-4000-8000-000000000001"


def err(res) -> str:
    return res.json()["error"]["code"]


# ---------------------------------------------------------------------------
# Abrir u obtener
# ---------------------------------------------------------------------------

async def test_staff_opens_a_chat_once_and_it_is_idempotent(api, world):
    as_user(api, "a1", "admin")
    first = await api.post("/direct-chats", json={"target_user_id": "c1"})
    assert first.status_code == 201
    chat = first.json()["chat"]
    assert chat["status"] == "open" and chat["opened_by"] == "a1" and chat["unread_count"] == 0
    assert chat["room_id"] == "direct:a1:c1"
    assert chat["other"] == {"id": "c1", "username": "ana", "role": "client", "is_active": True, "banned": False}
    assert chat["last_message_at"] is None and chat["last_message_preview"] is None

    again = await api.post("/direct-chats", json={"target_user_id": "c1"})
    assert again.status_code == 200 and again.json()["chat"]["id"] == chat["id"]

    # Un solo chat por pareja: abrirlo desde el otro lado (otro staff, mismo par no es posible; se prueba el orden)
    as_user(api, "g1", "agent")
    other_side = await api.post("/direct-chats", json={"target_user_id": "a1"})
    assert other_side.status_code == 201 and other_side.json()["chat"]["room_id"] == "direct:a1:g1"
    assert await world.rows("SELECT COUNT(*) FROM direct_chats") == [(2,)]
    # Ambos miembros existen, sin ocultar y con 0 no leidos
    assert await world.chat("a1", "c1") == (chat["id"], "open", 0, 0, False, False)


async def test_the_client_sees_the_chat_the_staff_opened_but_cannot_open_one(api, world):
    as_user(api, "g1", "agent")
    assert (await api.post("/direct-chats", json={"target_user_id": "c1"})).status_code == 201
    as_user(api, "c1", "client")
    listing = (await api.get("/direct-chats")).json()["chats"]
    assert [(c["room_id"], c["other"]["username"], c["other"]["role"]) for c in listing] == [("direct:c1:g1", "agent", "agent")]
    # El client nunca inicia: ni con un agente ni con otro client
    for target in ("g1", "c2", "a1"):
        res = await api.post("/direct-chats", json={"target_user_id": target})
        assert (res.status_code, err(res)) == (403, "FORBIDDEN"), target


@pytest.mark.parametrize("role,uid", [("admin", "a1"), ("agent", "g1")])
async def test_staff_can_open_with_anyone(api, world, role, uid):
    as_user(api, uid, role)
    for target in ("c1", "g2", "a2"):
        if target == uid:
            continue
        res = await api.post("/direct-chats", json={"target_user_id": target})
        assert res.status_code == 201, (uid, target, res.text)


async def test_open_error_codes(api, world):
    as_user(api, "a1", "admin")
    cases = [
        ({"target_user_id": "a1"}, 400, "CANNOT_CHAT_SELF"),
        ({"target_user_id": "nadie"}, 404, "USER_NOT_FOUND"),
        ({"target_user_id": "x1"}, 404, "USER_NOT_FOUND"),   # existe, pero en otro proyecto
        ({"target_user_id": "a:b"}, 400, "VALIDATION_ERROR"),   # no puede armar una sala
        ({"target_user_id": ""}, 400, "VALIDATION_ERROR"),
        ({"target_user_id": "c" * 65}, 400, "VALIDATION_ERROR"),
        ({}, 400, "VALIDATION_ERROR"),
    ]
    for body, status, code in cases:
        res = await api.post("/direct-chats", json=body)
        assert (res.status_code, err(res)) == (status, code), body
    await world.set_user("c2", is_active=0)
    res = await api.post("/direct-chats", json={"target_user_id": "c2"})
    assert (res.status_code, err(res)) == (409, "TARGET_INACTIVE")
    await world.set_user("c3", banned=1)
    res = await api.post("/direct-chats", json={"target_user_id": "c3"})
    assert (res.status_code, err(res)) == (409, "TARGET_BANNED")
    # Un bloqueo vencido no cuenta
    await world.set_user("c3", banned_until="2020-01-01T00:00:00Z")
    assert (await api.post("/direct-chats", json={"target_user_id": "c3"})).status_code == 201
    assert "message" not in res.json()["error"]


async def test_open_resurfaces_a_chat_the_opener_had_hidden_and_returns_closed_ones(api, world):
    as_user(api, "a1", "admin")
    chat = (await api.post("/direct-chats", json={"target_user_id": "c1"})).json()["chat"]
    assert (await api.delete("/direct-chats/" + chat["id"])).status_code == 204
    assert (await api.get("/direct-chats")).json()["chats"] == []
    reopened = await api.post("/direct-chats", json={"target_user_id": "c1"})
    assert reopened.status_code == 200 and reopened.json()["chat"]["id"] == chat["id"]
    assert len((await api.get("/direct-chats")).json()["chats"]) == 1
    # Cerrado: se devuelve tal cual (sin importar el estado)
    assert (await api.post("/direct-chats/" + chat["id"] + "/close")).status_code == 200
    closed = await api.post("/direct-chats", json={"target_user_id": "c1"})
    assert closed.status_code == 200 and closed.json()["chat"]["status"] == "closed"


# ---------------------------------------------------------------------------
# Lista
# ---------------------------------------------------------------------------

async def test_list_orders_by_activity_hides_hidden_and_is_per_viewer(api, world):
    ids = {}
    for target in ("c1", "c2", "g1"):
        ids[target] = await world.open_direct("a1", target)
    await world.add_message(ids["c1"], "a1", "viejo", created_at="2099-03-01T10:00:00Z")
    await world.add_message(ids["c2"], "c2", "nuevo", created_at="2099-03-02T10:00:00Z")
    for room, text, sender, when in ((ids["c1"], "viejo", "a1", "2099-03-01T10:00:00Z"), (ids["c2"], "nuevo", "c2", "2099-03-02T10:00:00Z")):
        await world.db.execute(
            "UPDATE direct_chats SET last_message_at = ?, last_message_sender_id = ?, last_message_preview = ?,"
            " last_message_type = 'text' WHERE room_id = ?", (when, sender, text, room),
        )
    await world.db.commit()
    as_user(api, "a1", "admin")
    chats = (await api.get("/direct-chats")).json()["chats"]
    # Ordenados por ultimo mensaje (2099: mas nuevos que la fecha de creacion de g1, que no tiene mensajes)
    assert [c["other"]["id"] for c in chats][:2] == ["c2", "c1"]
    assert chats[0]["last_message_preview"] == "nuevo" and chats[0]["last_message_sender_id"] == "c2"
    # Los de otro no aparecen ni siquiera para un admin
    as_user(api, "a2", "admin")
    assert (await api.get("/direct-chats")).json()["chats"] == []
    # Oculta para a1: desaparece solo para el
    await world.db.execute(
        "UPDATE direct_chat_members SET hidden_at = '2026-01-01T00:00:00Z' WHERE user_id = 'a1'"
        " AND chat_id = (SELECT id FROM direct_chats WHERE room_id = ?)", (ids["c2"],),
    )
    await world.db.commit()
    as_user(api, "a1", "admin")
    assert ids["c2"] not in [c["room_id"] for c in (await api.get("/direct-chats")).json()["chats"]]
    as_user(api, "c2", "client")
    assert [c["room_id"] for c in (await api.get("/direct-chats")).json()["chats"]] == [ids["c2"]]


async def test_list_marks_the_other_account_as_inactive_or_banned(api, world):
    await world.open_direct("a1", "c1")
    await world.open_direct("a1", "c2")
    await world.set_user("c1", is_active=0)
    await world.set_user("c2", banned=1)
    as_user(api, "a1", "admin")
    by_user = {c["other"]["id"]: c["other"] for c in (await api.get("/direct-chats")).json()["chats"]}
    assert by_user["c1"]["is_active"] is False and by_user["c1"]["banned"] is False
    assert by_user["c2"]["banned"] is True and by_user["c2"]["is_active"] is True


async def test_endpoints_require_a_session():
    from fastapi import FastAPI
    from httpx import ASGITransport, AsyncClient

    import app.api.v1.direct_chats as direct_api
    from app.core.errors import http_exception_handler
    from starlette.exceptions import HTTPException as StarletteHTTPException

    async def no_db():
        return None  # sin sesion no se llega a la base: que nada abra la base real

    app = FastAPI()
    app.include_router(direct_api.router, prefix="/direct-chats")
    app.add_exception_handler(StarletteHTTPException, http_exception_handler)
    app.dependency_overrides[real_get_db] = no_db
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        for method, path in (("get", "/direct-chats"), ("post", "/direct-chats"), ("get", "/direct-chats/search-users?q=a"),
                             ("post", "/direct-chats/x/close"), ("delete", "/direct-chats/x"), ("post", "/direct-chats/x/read")):
            res = await getattr(client, method)(path)
            assert res.status_code == 401 and res.json() == {"error": {"code": "AUTH_MISSING_TOKEN"}}, (method, path)


# ---------------------------------------------------------------------------
# Busqueda de usuarios
# ---------------------------------------------------------------------------

async def test_search_users_is_staff_only(api, world):
    as_user(api, "c1", "client")
    res = await api.get("/direct-chats/search-users", params={"q": "a"})
    assert (res.status_code, err(res)) == (403, "FORBIDDEN")
    for uid, role in (("a1", "admin"), ("g1", "agent")):
        as_user(api, uid, role)
        assert (await api.get("/direct-chats/search-users", params={"q": "a"})).status_code == 200


async def test_search_users_filters_orders_and_caps_at_ten(api, world):
    for i in range(15):
        await world.add_user("u%02d" % i, "Zed%02d" % i)
    await world.add_user("inac", "zed_inactive", active=0)
    await world.add_user("ban", "zed_banned", banned=1)
    await world.add_user("oth", "zed_other_project", project="p2")
    as_user(api, "a1", "admin")
    res = await api.get("/direct-chats/search-users", params={"q": "ZED"})
    users = res.json()["users"]
    assert res.status_code == 200 and len(users) == 10
    names = [u["username"] for u in users]
    assert names == sorted(names, key=str.lower)
    assert set(users[0]) == {"id", "username", "role", "banned"}

    # Los filtros: inactivos y otros proyectos nunca; los bloqueados vienen marcados
    res = await api.get("/direct-chats/search-users", params={"q": "zed_"})
    by_name = {u["username"]: u for u in res.json()["users"]}
    assert "zed_inactive" not in by_name and "zed_other_project" not in by_name
    assert by_name["zed_banned"]["banned"] is True
    # Sin el propio usuario
    mine = (await api.get("/direct-chats/search-users", params={"q": "boss"})).json()["users"]
    assert mine == []
    as_user(api, "g1", "agent")
    assert [u["username"] for u in (await api.get("/direct-chats/search-users", params={"q": "boss"})).json()["users"]] == ["boss"]


async def test_search_users_escapes_like_wildcards_and_normalizes(api, world):
    await world.add_user("w1", "a_b")
    await world.add_user("w2", "axb")
    await world.add_user("w3", "100%real")
    await world.add_user("w4", "100xreal")
    as_user(api, "a1", "admin")

    async def search(q):
        res = await api.get("/direct-chats/search-users", params={"q": q})
        assert res.status_code == 200, (q, res.text)
        return [u["username"] for u in res.json()["users"]]

    assert await search("a_b") == ["a_b"]            # "_" es literal, no "cualquier caracter"
    assert await search("100%") == ["100%real"]      # "%" es literal
    assert await search("%") == ["100%real"]
    assert await search("_") == ["a_b"]
    assert await search("\\") == []                  # una barra sola no rompe la consulta
    assert await search("  ANA  ") == ["ana"]        # mayusculas y espacios de los bordes
    assert await search("a'; DROP TABLE users; --") == []
    assert (await world.rows("SELECT COUNT(*) FROM users"))[0][0] > 5


async def test_search_users_query_limits(api, world):
    as_user(api, "a1", "admin")
    for params in ({}, {"q": ""}, {"q": "   "}, {"q": "x" * 41}):
        res = await api.get("/direct-chats/search-users", params=params)
        assert (res.status_code, err(res)) == (400, "VALIDATION_ERROR"), params
    assert (await api.get("/direct-chats/search-users", params={"q": "x" * 40})).status_code == 200
    assert (await api.get("/direct-chats/search-users", params={"q": "a"})).status_code == 200


async def test_rate_limits_answer_429(api, world, monkeypatch):
    import app.api.v1.direct_chats as direct_api

    monkeypatch.setattr(direct_api, "SEARCH_RATE", (2, 60))
    monkeypatch.setattr(direct_api, "OPEN_RATE", (1, 60))
    as_user(api, "a1", "admin")
    codes = [(await api.get("/direct-chats/search-users", params={"q": "a"})).status_code for _ in range(3)]
    assert codes == [200, 200, 429]
    assert (await api.post("/direct-chats", json={"target_user_id": "c1"})).status_code == 201
    limited = await api.post("/direct-chats", json={"target_user_id": "c2"})
    assert (limited.status_code, err(limited)) == (429, "RATE_LIMITED")


# ---------------------------------------------------------------------------
# Cerrar, reabrir, borrar y leer
# ---------------------------------------------------------------------------

async def _chat_id(world, a, b):
    await world.open_direct(a, b)
    return (await world.chat(a, b))[0]


@pytest.mark.parametrize("role,uid", [("admin", "a1"), ("agent", "g1")])
async def test_close_and_reopen_by_staff_participant(api, world, role, uid):
    chat_id = await _chat_id(world, uid, "c1")
    as_user(api, uid, role)
    closed = await api.post("/direct-chats/%s/close" % chat_id)
    assert closed.status_code == 200 and closed.json()["chat"]["status"] == "closed"
    assert closed.json()["chat"]["closed_by"] == uid and closed.json()["chat"]["closed_at"]
    # Marca de sistema en el historial, y direct:updated a los dos
    marks = await world.rows("SELECT content, content_type, sender_id FROM messages WHERE room_id = ?", (room_id_for(uid, "c1"),))
    assert marks == [("direct_closed", "system", uid)]
    for user in (uid, "c1"):
        updates = world.sio.to_room("direct:updated", "user:" + user)
        assert updates and updates[-1]["chat"]["status"] == "closed" and updates[-1]["chat"]["other"]["id"] != user
    world.sio.clear()
    reopened = await api.post("/direct-chats/%s/reopen" % chat_id)
    assert reopened.json()["chat"]["status"] == "open" and reopened.json()["chat"]["closed_at"] is None
    assert [r[0] for r in await world.rows("SELECT content FROM messages ORDER BY rowid")] == ["direct_closed", "direct_reopened"]
    assert world.sio.to_room("direct:updated", "user:c1")[-1]["chat"]["status"] == "open"
    # El marcador no cuenta como ultimo mensaje ni suma no leidos
    assert (await world.one("SELECT last_message_at FROM direct_chats WHERE id = ?", (chat_id,))) == (None,)
    assert (await world.chat(uid, "c1"))[2:4] == (0, 0)


async def test_close_and_reopen_permissions_and_states(api, world):
    chat_id = await _chat_id(world, "a1", "c1")
    # El cliente participante no cierra ni reabre
    as_user(api, "c1", "client")
    for action in ("close", "reopen"):
        res = await api.post("/direct-chats/%s/%s" % (chat_id, action))
        assert (res.status_code, err(res)) == (403, "FORBIDDEN"), action
    # Un admin o agente que NO participa recibe 404 (no se revela que existe)
    for uid, role in (("a2", "admin"), ("g2", "agent"), ("c2", "client")):
        as_user(api, uid, role)
        for action in ("close", "reopen"):
            res = await api.post("/direct-chats/%s/%s" % (chat_id, action))
            assert (res.status_code, err(res)) == (404, "NOT_FOUND"), (uid, action)
    as_user(api, "a1", "admin")
    res = await api.post("/direct-chats/%s/reopen" % chat_id)
    assert (res.status_code, err(res)) == (409, "DIRECT_NOT_CLOSED")
    assert (await api.post("/direct-chats/%s/close" % chat_id)).status_code == 200
    res = await api.post("/direct-chats/%s/close" % chat_id)
    assert (res.status_code, err(res)) == (409, "DIRECT_CLOSED")
    # Los intentos rechazados no dejan marcas
    assert await world.rows("SELECT COUNT(*) FROM messages") == [(1,)]


# ---------------------------------------------------------------------------
# Rol vigente en la base manda sobre el del token (token viejo tras un cambio de rol)
# ---------------------------------------------------------------------------

async def test_demoted_agent_with_old_token_cannot_search_or_open(api, world):
    await world.set_user("g1", role="client")
    as_user(api, "g1", "agent")  # el token aun dice agent
    res = await api.get("/direct-chats/search-users", params={"q": "a"})
    assert (res.status_code, err(res)) == (403, "FORBIDDEN")
    res = await api.post("/direct-chats", json={"target_user_id": "c1"})
    assert (res.status_code, err(res)) == (403, "FORBIDDEN")
    assert await world.rows("SELECT COUNT(*) FROM direct_chats") == [(0,)]


async def test_demoted_agent_cannot_resurface_a_hidden_chat(api, world):
    chat_id = await _chat_id(world, "g1", "c1")
    as_user(api, "g1", "agent")
    assert (await api.delete("/direct-chats/%s" % chat_id)).status_code == 204
    await world.set_user("g1", role="client")
    res = await api.post("/direct-chats", json={"target_user_id": "c1"})
    assert (res.status_code, err(res)) == (403, "FORBIDDEN")
    assert (await world.chat("g1", "c1"))[4] is True  # sigue oculto


async def test_promoted_client_with_old_token_gets_the_current_role(api, world):
    """El rol vigente decide en ambos sentidos: un cliente promovido puede buscar y abrir sin volver a iniciar sesion."""
    await world.set_user("c1", role="agent")
    as_user(api, "c1", "client")  # el token aun dice client
    assert (await api.get("/direct-chats/search-users", params={"q": "bob"})).status_code == 200
    res = await api.post("/direct-chats", json={"target_user_id": "c2"})
    assert res.status_code == 201


async def test_demoted_admin_with_old_token_cannot_close_or_reopen(api, world):
    chat_id = await _chat_id(world, "a1", "c1")
    as_user(api, "a1", "admin")
    assert (await api.post("/direct-chats/%s/close" % chat_id)).status_code == 200
    await world.set_user("a1", role="client")
    for action in ("reopen",):
        res = await api.post("/direct-chats/%s/%s" % (chat_id, action))
        assert (res.status_code, err(res)) == (403, "FORBIDDEN")
    await world.set_user("a1", role="admin")
    assert (await api.post("/direct-chats/%s/reopen" % chat_id)).status_code == 200
    await world.set_user("a1", role="client")
    res = await api.post("/direct-chats/%s/close" % chat_id)
    assert (res.status_code, err(res)) == (403, "FORBIDDEN")
    assert (await world.chat("a1", "c1"))[1] == "open"


async def test_deactivated_user_with_valid_token_is_refused_by_the_scope_guard(world):
    """La guarda real de REST (que los tests de API sustituyen) rechaza a un desactivado: 403, igual que el resto."""
    from fastapi import HTTPException
    from app.core.guards import _resolve_scope

    await world.set_user("g1", is_active=0)
    with pytest.raises(HTTPException) as info:
        await _resolve_scope({"sub": "g1", "project_id": PROJECT, "role": "agent"}, world.db)
    assert (info.value.status_code, info.value.detail) == (403, "FORBIDDEN")


async def test_unknown_malformed_and_foreign_project_ids_are_404(api, world):
    chat_id = await _chat_id(world, "a1", "c1")
    as_user(api, "a1", "admin")
    for bad in ("no-existe", "a:b", UUID_LIKE, "x" * 70):
        for method, path in (("post", "/direct-chats/%s/close"), ("post", "/direct-chats/%s/reopen"),
                             ("delete", "/direct-chats/%s"), ("post", "/direct-chats/%s/read")):
            res = await getattr(api, method)(path % bad)
            assert (res.status_code, err(res)) == (404, "NOT_FOUND"), (bad, path)
    # Un usuario de OTRO proyecto, con el id real, tampoco lo ve
    as_user(api, "x1", "admin", project="p2")
    for method, path in (("post", "/direct-chats/%s/close"), ("delete", "/direct-chats/%s"), ("post", "/direct-chats/%s/read")):
        res = await getattr(api, method)(path % chat_id)
        assert (res.status_code, err(res)) == (404, "NOT_FOUND")
    assert (await api.get("/direct-chats")).json()["chats"] == []


async def test_delete_hides_only_for_the_one_who_deletes_and_is_idempotent(api, world):
    chat_id = await _chat_id(world, "a1", "c1")
    await world.db.execute("UPDATE direct_chat_members SET unread_count = 3 WHERE user_id = 'c1'")
    await world.db.commit()
    as_user(api, "c1", "client")
    res = await api.delete("/direct-chats/" + chat_id)
    assert res.status_code == 204 and res.content == b""
    assert (await api.get("/direct-chats")).json()["chats"] == []
    assert (await api.delete("/direct-chats/" + chat_id)).status_code == 204  # idempotente
    assert (await world.chat("a1", "c1"))[2:] == (0, 0, False, True)           # no leidos a 0, solo oculto para c1
    # El otro la sigue viendo
    as_user(api, "a1", "admin")
    assert len((await api.get("/direct-chats")).json()["chats"]) == 1
    # Un no participante no puede borrarla (404) y no la toca
    as_user(api, "a2", "admin")
    assert (await api.delete("/direct-chats/" + chat_id)).status_code == 404
    # Avisa a las pestanas de quien borro y lo saca de la sala
    assert world.sio.to_room("direct:removed", "user:c1")[0] == {"id": chat_id, "room_id": "direct:a1:c1"}


async def test_delete_works_on_a_closed_chat_and_for_the_staff(api, world):
    chat_id = await _chat_id(world, "g1", "c1")
    as_user(api, "g1", "agent")
    await api.post("/direct-chats/%s/close" % chat_id)
    assert (await api.delete("/direct-chats/" + chat_id)).status_code == 204
    assert (await world.chat("g1", "c1"))[4:] == (True, False)


async def test_read_resets_unread_and_refuses_hidden_and_foreign(api, world):
    chat_id = await _chat_id(world, "a1", "c1")
    await world.db.execute("UPDATE direct_chat_members SET unread_count = 4 WHERE user_id = 'c1'")
    await world.db.commit()
    as_user(api, "c1", "client")
    res = await api.post("/direct-chats/%s/read" % chat_id)
    assert res.status_code == 200 and res.json()["chat"]["unread_count"] == 0
    assert (await world.chat("a1", "c1"))[3] == 0
    assert (await world.one("SELECT last_read_at FROM direct_chat_members WHERE user_id = 'c1'"))[0]
    # Sus otras pestanas se enteran
    assert world.sio.to_room("direct:updated", "user:c1")[-1]["chat"]["unread_count"] == 0
    as_user(api, "a2", "admin")
    assert (await api.post("/direct-chats/%s/read" % chat_id)).status_code == 404
    as_user(api, "c1", "client")
    await api.delete("/direct-chats/" + chat_id)
    res = await api.post("/direct-chats/%s/read" % chat_id)
    assert (res.status_code, err(res)) == (409, "DIRECT_HIDDEN")


# ---------------------------------------------------------------------------
# validate_room_access (la unica puerta de socket, historial REST y subida)
# ---------------------------------------------------------------------------

async def test_room_access_matrix(world):
    room = await world.open_direct("a1", "c1")
    db = world.db

    async def access(uid, role, room_id=room, project=PROJECT):
        return await validate_room_access(project, uid, role, room_id, db)

    assert await access("a1", "admin") and await access("c1", "client")
    # Ni un admin ni un agente ajenos entran (antes entraba cualquier staff)
    assert not await access("a2", "admin") and not await access("g1", "agent") and not await access("c2", "client")
    # Un client con un id arbitrario, sin conversacion: no
    assert not await access("c1", "client", "direct:c1:c2")
    assert not await access("c1", "client", "direct:c1:nadie")
    assert not await access("c1", "client", "direct:c1")          # mal formada
    assert not await access("c1", "client", "direct:c1:c2:c3")
    # Otro proyecto: ni el participante con el project_id ajeno
    assert not await access("a1", "admin", project="p2")
    # Que el rol de la sesion diga admin no cambia nada: manda la conversacion
    assert not await access("c1", "admin", "direct:c1:c2")
    # Oculta para el: no entra, y el codigo de error lo distingue
    await world.db.execute("UPDATE direct_chat_members SET hidden_at = '2026-01-01T00:00:00Z' WHERE user_id = 'c1'")
    await world.db.commit()
    assert not await access("c1", "client") and await access("a1", "admin")
    assert await room_denial_code(PROJECT, "c1", room, db) == "DIRECT_HIDDEN"
    assert await room_denial_code(PROJECT, "a2", room, db) == "FORBIDDEN_ROOM"        # un ajeno no se entera
    assert await room_denial_code(PROJECT, "c1", "direct:c1:c2", db) == "FORBIDDEN_ROOM"
    assert await room_denial_code(PROJECT, "c1", "general", db) == "FORBIDDEN_ROOM"
    # Reaparece al des-ocultar
    await world.db.execute("UPDATE direct_chat_members SET hidden_at = NULL")
    await world.db.commit()
    assert await access("c1", "client")


async def test_rest_history_follows_the_same_rule(api, world):
    room = await world.open_direct("a1", "c1")
    await world.add_message(room, "a1", "secreto")
    as_user(api, "c1", "client")
    res = await api.get("/messages/" + room)
    assert res.status_code == 200 and [m["content"] for m in res.json()["messages"]] == ["secreto"]
    as_user(api, "a2", "admin")
    res = await api.get("/messages/" + room)
    assert (res.status_code, err(res)) == (403, "FORBIDDEN_ROOM")
    as_user(api, "c2", "client")
    assert err(await api.get("/messages/" + room)) == "FORBIDDEN_ROOM"
    assert err(await api.get("/messages/direct:c2:c3")) == "FORBIDDEN_ROOM"
    as_user(api, "c1", "client")
    await api.delete("/direct-chats/" + (await world.chat("a1", "c1"))[0])
    res = await api.get("/messages/" + room)
    assert (res.status_code, err(res)) == (403, "DIRECT_HIDDEN")


# ---------------------------------------------------------------------------
# Subida de imagenes en directos
# ---------------------------------------------------------------------------

async def _upload(api, room, caption=""):
    return await api.post(
        "/upload/" + room, files={"file": ("foto.png", png_bytes(), "image/png")}, data={"content": caption},
    )


async def test_upload_in_a_direct_updates_the_inbox(api, world):
    room = await world.open_direct("a1", "c1")
    as_user(api, "a1", "admin")
    res = await _upload(api, room)
    assert res.status_code == 200
    # Solo imagen: sin vista previa, rotulada por tipo; suma un no leido al otro
    assert await world.one(
        "SELECT last_message_preview, last_message_type, last_message_sender_id FROM direct_chats WHERE room_id = ?", (room,),
    ) == (None, "image", "a1")
    assert (await world.chat("a1", "c1"))[2:4] == (0, 1)
    update = world.sio.to_room("direct:updated", "user:c1")[-1]["chat"]
    assert update["unread_count"] == 1 and update["last_message_type"] == "image" and update["last_message_preview"] is None
    assert world.sio.to_room("direct:updated", "user:a1")[-1]["chat"]["unread_count"] == 0
    assert [d for d, _k in world.sio.of("message:notify")] == [{"room_id": room}]
    # Con texto: la vista previa es el texto
    await _upload(api, room, "mira esto")
    assert (await world.one("SELECT last_message_preview, last_message_type FROM direct_chats"))== ("mira esto", "text+image")


async def test_upload_rules_in_a_direct(api, world):
    room = await world.open_direct("a1", "c1")

    async def attempt(uid, role):
        as_user(api, uid, role)
        res = await _upload(api, room)
        return res.status_code, err(res) if res.status_code != 200 else ""

    assert await attempt("a2", "admin") == (403, "FORBIDDEN_ROOM")         # ajeno
    assert await attempt("c2", "client") == (403, "FORBIDDEN_ROOM")
    assert await attempt("c1", "client") == (200, "")
    # Una sala sin conversacion: un client con un id arbitrario
    as_user(api, "c1", "client")
    res = await _upload(api, "direct:c1:c2")
    assert (res.status_code, err(res)) == (403, "FORBIDDEN_ROOM")
    # El remitente desactivado, y el otro participante desactivado
    await world.set_user("a1", is_active=0)
    assert await attempt("a1", "admin") == (403, "USER_INACTIVE")
    assert await attempt("c1", "client") == (403, "TARGET_INACTIVE")
    await world.set_user("a1", is_active=1)
    # Bloqueado
    await world.set_user("c1", banned=1)
    assert await attempt("c1", "client") == (403, "USER_BANNED")
    await world.set_user("c1", banned=0)
    # Cerrado
    as_user(api, "a1", "admin")
    await api.post("/direct-chats/%s/close" % (await world.chat("a1", "c1"))[0])
    assert await attempt("a1", "admin") == (403, "DIRECT_CLOSED")
    assert await attempt("c1", "client") == (403, "DIRECT_CLOSED")
    # Oculto para quien sube
    as_user(api, "c1", "client")
    await api.delete("/direct-chats/%s" % (await world.chat("a1", "c1"))[0])
    assert await attempt("c1", "client") == (403, "DIRECT_HIDDEN")
    # Nada de lo rechazado dejo mensajes ni archivos
    assert await world.rows("SELECT COUNT(*) FROM attachments") == [(1,)]
    assert await world.rows("SELECT COUNT(*) FROM messages WHERE content_type != 'system'") == [(1,)]


async def test_upload_error_codes_survive_the_global_error_handler(api, world):
    """El HTTPException de la subida lleva el codigo dentro de `detail.error.code`: el manejador global lo desenvuelve."""
    room = await world.open_direct("a1", "c1")
    as_user(api, "a1", "admin")
    await api.post("/direct-chats/%s/close" % (await world.chat("a1", "c1"))[0])
    res = await _upload(api, room)
    assert res.status_code == 403 and res.json() == {"error": {"code": "DIRECT_CLOSED"}}


async def test_upload_reappears_a_hidden_chat_for_the_other(api, world):
    room = await world.open_direct("a1", "c1")
    as_user(api, "c1", "client")
    await api.delete("/direct-chats/%s" % (await world.chat("a1", "c1"))[0])
    as_user(api, "a1", "admin")
    assert (await _upload(api, room)).status_code == 200
    assert (await world.chat("a1", "c1"))[4:] == (False, False)
    as_user(api, "c1", "client")
    chats = (await api.get("/direct-chats")).json()["chats"]
    assert len(chats) == 1 and chats[0]["unread_count"] == 1


# ---------------------------------------------------------------------------
# Notificaciones
# ---------------------------------------------------------------------------

async def test_notification_targets_use_the_chat_members_and_skip_inactive_and_banned(world):
    room = await world.open_direct("a1", "c1")
    db = world.db
    assert await notification_targets(db, PROJECT, room, "a1") == ["c1"]
    assert await notification_targets(db, PROJECT, room, "c1") == ["a1"]
    # Una sala que parece directa pero no tiene conversacion: nadie
    assert await notification_targets(db, PROJECT, "direct:c2:c3", "c2") == []
    assert await notification_targets(db, PROJECT, "direct:c2", "c2") == []
    # Otro proyecto: nadie
    assert await notification_targets(db, "p2", room, "a1") == []
    await world.set_user("c1", is_active=0)
    assert await notification_targets(db, PROJECT, room, "a1") == []
    await world.set_user("c1", is_active=1, banned=1)
    assert await notification_targets(db, PROJECT, room, "a1") == []
    await world.set_user("c1", banned=1, banned_until="2020-01-01T00:00:00Z")   # vencido: vuelve
    assert await notification_targets(db, PROJECT, room, "a1") == ["c1"]


# ---------------------------------------------------------------------------
# Vista previa
# ---------------------------------------------------------------------------

def test_preview_is_truncated_and_empty_for_images():
    assert preview_of("hola", "text") == "hola"
    assert preview_of("x" * 200, "text") == "x" * 80
    assert preview_of("  varias   palabras \n con salto ", "text") == "varias palabras con salto"
    assert preview_of("", "image") is None and preview_of("pie", "image") is None
    assert preview_of("   ", "text") is None
    assert preview_of("pie de foto", "text+image") == "pie de foto"


# ---------------------------------------------------------------------------
# Migracion 008 y backfill
# ---------------------------------------------------------------------------

@pytest.fixture
async def old_db(monkeypatch):
    """Una base como la de produccion antes de esta feature: migraciones 001 a 007."""
    conn = await aiosqlite.connect(":memory:")
    conn.row_factory = aiosqlite.Row

    async def fake_get_db():
        return conn

    monkeypatch.setattr(database, "get_db", fake_get_db)
    for path in sorted(MIGRATIONS_DIR.glob("*.sql")):
        if path.name >= "008":
            break
        await conn.executescript(path.read_text(encoding="utf-8"))
    await conn.execute("INSERT INTO projects (id, name, slug, api_key) VALUES ('p1', 'P', 'p', 'k1')")
    await conn.execute("INSERT INTO projects (id, name, slug, api_key) VALUES ('p2', 'Q', 'q', 'k2')")
    for uid, name, role, project in (
        ("a1", "boss", "admin", "p1"), ("c1", "ana", "client", "p1"), ("c2", "bob", "client", "p1"),
        ("g1", "agent", "agent", "p1"), ("x1", "otro", "client", "p2"), ("x2", "otro2", "admin", "p2"),
    ):
        await conn.execute(
            "INSERT INTO users (id, project_id, email, username, password, role) VALUES (?, ?, ?, ?, 'x', ?)",
            (uid, project, uid + "@x.com", name, role),
        )
    await conn.commit()
    yield conn
    await conn.close()


async def _msg(conn, mid, room, sender, content="hola", ctype="text", at="2026-01-01T10:00:00Z", project="p1"):
    await conn.execute(
        "INSERT INTO messages (id, project_id, room_id, sender_id, content, content_type, created_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?)", (mid, project, room, sender, content, ctype, at),
    )


async def _all(conn, sql):
    async with conn.execute(sql) as cur:
        return [tuple(r) for r in await cur.fetchall()]


async def test_migration_010_drops_the_redundant_index_and_is_idempotent(old_db):
    conn = old_db
    await database.run_migrations()
    names = [r[0] for r in await _all(conn, "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'direct_chats'")]
    assert "idx_direct_chats_project" not in names
    assert "idx_direct_chats_purge" in names
    # La UNIQUE (project_id, user_a, user_b) sigue indexada por su indice automatico
    plan = await _all(conn, "EXPLAIN QUERY PLAN SELECT id FROM direct_chats WHERE project_id = 'p1' AND user_a = 'a' AND user_b = 'b'")
    assert "autoindex" in " ".join(str(r) for r in plan)
    # Segunda pasada completa (run_migrations corre todo en cada arranque): sin error y mismo estado
    await database.run_migrations()
    names = [r[0] for r in await _all(conn, "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'direct_chats'")]
    assert "idx_direct_chats_project" not in names


async def test_backfill_creates_one_chat_per_existing_direct_room(old_db):
    conn = old_db
    # a1 (admin) y c1: el cliente escribio primero; el admin es el staff y abre
    await _msg(conn, "m1", "direct:a1:c1", "c1", "hola admin", at="2026-01-01T10:00:00Z")
    await _msg(conn, "m2", "direct:a1:c1", "a1", "respondo", at="2026-01-01T10:05:00Z")
    await _msg(conn, "m3", "direct:a1:c1", "a1", "x" * 200, at="2026-01-01T10:09:00Z")
    await _msg(conn, "m3b", "direct:a1:c1", "a1", "Chat cerrado", ctype="system", at="2026-01-01T10:10:00Z")
    # Dos clientes entre si: sin staff, abre el primero que escribio
    await _msg(conn, "m4", "direct:c1:c2", "c2", "yo primero", at="2026-01-02T10:00:00Z")
    await _msg(conn, "m5", "direct:c1:c2", "c1", "", ctype="image", at="2026-01-02T10:01:00Z")
    # Un tercero (staff) escribio en un directo ajeno con la regla vieja: no cuenta como abridor
    await _msg(conn, "m6", "direct:c1:c2", "g1", "me meti", at="2026-01-02T09:00:00Z")
    # Ignoradas: un par que no existe, ids fuera de orden, otro proyecto mezclado, forma rara
    await _msg(conn, "m7", "direct:c1:nadie", "c1")
    await _msg(conn, "m8", "direct:c2:c1", "c1")
    await _msg(conn, "m9", "direct:x1:x2", "x1", project="p2")           # par de p2: existe en p2, se crea alli
    await _msg(conn, "m10", "direct:a1:x1", "a1")                         # a1 es de p1 y x1 de p2: no existe como par
    await _msg(conn, "m11", "direct:", "a1")
    await _msg(conn, "m12", "direct:a1", "a1")
    await _msg(conn, "m13", "general", "a1")
    await conn.commit()

    await database.run_migrations()

    chats = await _all(
        conn,
        "SELECT project_id, user_a, user_b, room_id, opened_by, status, closed_at, last_message_at,"
        " last_message_sender_id, last_message_preview, last_message_type FROM direct_chats ORDER BY room_id",
    )
    assert chats == [
        ("p1", "a1", "c1", "direct:a1:c1", "a1", "open", None, "2026-01-01T10:09:00Z", "a1", "x" * 80, "text"),
        ("p1", "c1", "c2", "direct:c1:c2", "c2", "open", None, "2026-01-02T10:01:00Z", "c1", None, "image"),
        ("p2", "x1", "x2", "direct:x1:x2", "x1", "open", None, "2026-01-01T10:00:00Z", "x1", "hola", "text"),
    ]
    members = await _all(conn, "SELECT user_id, hidden_at, last_read_at, unread_count FROM direct_chat_members ORDER BY chat_id, user_id")
    assert len(members) == 6 and all(m[1:] == (None, None, 0) for m in members)
    # Los mensajes no se tocaron: el historial se conserva
    assert (await _all(conn, "SELECT COUNT(*) FROM messages")) == [(14,)]


async def test_backfill_is_idempotent_and_keeps_user_state(old_db):
    conn = old_db
    await _msg(conn, "m1", "direct:a1:c1", "a1")
    await conn.commit()
    await database.run_migrations()
    before = await _all(conn, "SELECT id, project_id, room_id FROM direct_chats")
    await conn.execute("UPDATE direct_chat_members SET hidden_at = '2026-02-02T00:00:00Z', unread_count = 5 WHERE user_id = 'c1'")
    await conn.commit()
    await database.run_migrations()
    await database.run_migrations()
    assert await _all(conn, "SELECT id, project_id, room_id FROM direct_chats") == before
    assert await _all(conn, "SELECT COUNT(*) FROM direct_chat_members") == [(2,)]
    # Lo que cada persona ya hizo (ocultar, no leidos) se conserva al reiniciar
    assert await _all(conn, "SELECT hidden_at, unread_count FROM direct_chat_members WHERE user_id = 'c1'") == [("2026-02-02T00:00:00Z", 5)]


async def test_schema_enforces_one_chat_per_pair_and_ordered_ids(old_db):
    conn = old_db
    await database.run_migrations()
    insert = ("INSERT INTO direct_chats (id, project_id, user_a, user_b, room_id, opened_by)"
              " VALUES (?, 'p1', ?, ?, ?, 'a1')")
    await conn.execute(insert, ("k1", "a1", "c1", "direct:a1:c1"))
    for args in (("k2", "a1", "c1", "direct:a1:c1"),      # misma pareja y sala
                 ("k3", "a1", "c1", "direct:otra"),        # misma pareja, otra sala
                 ("k4", "c1", "a1", "direct:c1:a1")):      # ids fuera de orden
        with pytest.raises(aiosqlite.IntegrityError):
            await conn.execute(insert, args)
    with pytest.raises(aiosqlite.IntegrityError):
        await conn.execute("INSERT INTO direct_chats (id, project_id, user_a, user_b, room_id, opened_by, status)"
                           " VALUES ('k5', 'p1', 'a1', 'c2', 'direct:a1:c2', 'a1', 'weird')")
    # El mismo par puede existir en otro proyecto
    await conn.execute("INSERT INTO direct_chats (id, project_id, user_a, user_b, room_id, opened_by)"
                       " VALUES ('k6', 'p2', 'a1', 'c1', 'direct:a1:c1', 'a1')")


async def test_members_cascade_with_their_chat(old_db):
    conn = old_db
    await conn.execute("PRAGMA foreign_keys=ON")
    await _msg(conn, "m1", "direct:a1:c1", "a1")
    await conn.commit()
    await database.run_migrations()
    assert (await _all(conn, "SELECT COUNT(*) FROM direct_chat_members")) == [(2,)]
    await conn.execute("DELETE FROM direct_chats")
    assert (await _all(conn, "SELECT COUNT(*) FROM direct_chat_members")) == [(0,)]


# ---------------------------------------------------------------------------
# Purga: solo chats cerrados viejos
# ---------------------------------------------------------------------------

OLD = "2020-01-01T00:00:00Z"


async def _attach(world, room, message_id, name):
    """Un adjunto con su archivo real en disco, donde lo dejaria la subida (UPLOAD_DIR/<proyecto>/chat/<sala>/...)."""
    folder = Path(world.upload_dir) / PROJECT / "chat" / room.replace(":", "_") / "2020" / "01"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / name
    path.write_bytes(b"webp")
    url = "/uploads/" + path.relative_to(Path(world.upload_dir)).as_posix()
    await world.db.execute(
        "INSERT INTO attachments (id, project_id, message_id, room_id, filename, original_name, size_bytes, width,"
        " height, url, created_at) VALUES (?, ?, ?, ?, ?, 'f.png', 4, 1, 1, ?, ?)",
        ("att-" + name, PROJECT, message_id, room, name, url, OLD),
    )
    await world.db.commit()
    return path


async def test_purge_only_removes_old_closed_direct_chats(world):
    old_closed = await world.open_direct("a1", "c1")
    recent_closed = await world.open_direct("a1", "c2")
    old_open = await world.open_direct("a1", "g1")
    await world.db.execute("UPDATE direct_chats SET status = 'closed', closed_at = ? WHERE room_id = ?", (OLD, old_closed))
    await world.db.execute(
        "UPDATE direct_chats SET status = 'closed', closed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE room_id = ?",
        (recent_closed,),
    )
    await world.db.commit()
    files = {}
    for room, tag in ((old_closed, "oc"), (recent_closed, "rc"), (old_open, "oo")):
        mid = await world.add_message(room, "a1", "viejo " + tag, created_at=OLD, msg_id="m-" + tag)
        files[tag] = await _attach(world, room, mid, tag + ".webp")
    await world.add_message("general", "c1", "viejo general", created_at=OLD, msg_id="m-gen")
    await world.add_message("ticket:t1", "c1", "viejo ticket", created_at=OLD, msg_id="m-tic")
    await world.add_message("direct:c2:c3", "c2", "huerfano", created_at=OLD, msg_id="m-orf")   # sin conversacion
    await world.add_message("direct:c2:c3", "c2", "huerfano nuevo", msg_id="m-orf2")

    await cleanup_module.purge_old_messages()

    remaining = {r[0] for r in await world.rows("SELECT id FROM messages")}
    # Se van: el cerrado viejo, el general viejo y el huerfano viejo. Se quedan todos los demas.
    assert remaining == {"m-rc", "m-oo", "m-tic", "m-orf2"}
    chats = {r[0] for r in await world.rows("SELECT room_id FROM direct_chats")}
    assert chats == {recent_closed, old_open}
    assert await world.rows("SELECT COUNT(*) FROM direct_chat_members") == [(4,)]    # los del chat purgado cayeron
    assert not files["oc"].exists()                                                  # archivo del cerrado viejo
    assert files["rc"].exists() and files["oo"].exists()                              # los demas siguen
    assert {r[0] for r in await world.rows("SELECT id FROM attachments")} == {"att-rc.webp", "att-oo.webp"}


async def test_purge_falls_back_to_last_message_or_creation_when_closed_at_is_missing(world):
    room = await world.open_direct("a1", "c1")
    await world.db.execute(
        "UPDATE direct_chats SET status = 'closed', closed_at = NULL, last_message_at = ?, created_at = ? WHERE room_id = ?",
        (OLD, "2026-01-01T00:00:00Z", room),
    )
    await world.db.commit()
    await cleanup_module.purge_old_messages()
    assert await world.rows("SELECT COUNT(*) FROM direct_chats") == [(0,)]
    # Un abierto jamas se purga, por viejo que sea
    room = await world.open_direct("a1", "c2")
    await world.db.execute("UPDATE direct_chats SET created_at = ?, last_message_at = ? WHERE room_id = ?", (OLD, OLD, room))
    await world.db.commit()
    await cleanup_module.purge_old_messages()
    assert await world.rows("SELECT COUNT(*) FROM direct_chats") == [(1,)]


async def test_purge_never_deletes_files_outside_the_uploads_folder(world, tmp_path):
    room = await world.open_direct("a1", "c1")
    await world.db.execute("UPDATE direct_chats SET status = 'closed', closed_at = ? WHERE room_id = ?", (OLD, room))
    mid = await world.add_message(room, "a1", "viejo", created_at=OLD, msg_id="m-x")
    outside = tmp_path.parent / "no-tocar.txt"
    outside.write_text("importante")
    await world.db.execute(
        "INSERT INTO attachments (id, project_id, message_id, room_id, filename, original_name, size_bytes, width,"
        " height, url, created_at) VALUES ('att-x', ?, ?, ?, 'no-tocar.txt', 'f', 1, 1, 1, ?, ?)",
        (PROJECT, mid, room, "/uploads/../no-tocar.txt", OLD),
    )
    await world.db.commit()
    await cleanup_module.purge_old_messages()
    assert outside.exists() and outside.read_text() == "importante"
    assert await world.rows("SELECT COUNT(*) FROM direct_chats") == [(0,)]
