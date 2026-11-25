"""
Buzon de chats directos (b18), parte Socket.IO (handlers reales con un Socket.IO falso y la base con las migraciones).

Cubre:
- room:join: participante, ajeno, admin ajeno, client a un id arbitrario, oculto (DIRECT_HIDDEN). Unirse marca leido.
- message:send en directos: abierto, cerrado, oculto, remitente o destinatario inactivo, bloqueado, sin conversacion.
- Efectos: ultimo mensaje, no leidos del otro, reaparicion para ambos, direct:updated a los dos, message:notify.
- message:load_more, typing y message:delete de un directo ajeno.
- El evento `direct:open` ya no existe.
- Entregas diferidas (/testnotify) que ya no se entregan si el chat se cerro.
"""
import asyncio

import pytest

import app.sockets.events as events
from direct_world import NS, PROJECT, api, as_user, png_bytes, world  # noqa: F401  (fixtures)


async def _new(world, a="a1", b="c1"):
    room = await world.open_direct(a, b)
    world.sio.clear()
    return room


def _updates(world, user):
    return world.sio.to_room("direct:updated", "user:" + user)


# ---------------------------------------------------------------------------
# room:join y load_more
# ---------------------------------------------------------------------------

async def test_join_matrix(world):
    room = await _new(world)
    await world.add_message(room, "a1", "hola")
    for uid, role in (("a1", "admin"), ("c1", "client")):
        world.sio.clear()
        await world.join(uid, role, room)
        assert world.sio.errors() == [], uid
        (history, kwargs), = world.sio.of("message:history")
        assert [m["content"] for m in history["messages"]] == ["hola"] and kwargs["to"] == "sid-" + uid
        assert (("sid-" + uid), room) in world.sio.entered
    # Ajenos: ni un admin, ni un agente, ni un client; y un client con un id arbitrario
    for uid, role, target in (("a2", "admin", room), ("g1", "agent", room), ("c2", "client", room),
                              ("c1", "client", "direct:c1:c2"), ("c1", "client", "direct:c1:nadie")):
        world.sio.clear()
        world.sio.entered.clear()
        await world.join(uid, role, target)
        assert world.sio.errors() == ["FORBIDDEN_ROOM"], (uid, target)
        assert world.sio.entered == [] and world.sio.of("message:history") == []


async def test_join_hidden_is_direct_hidden_and_resurfaces_after_unhide(world):
    room = await _new(world)
    chat_id = (await world.chat("a1", "c1"))[0]
    await world.db.execute("UPDATE direct_chat_members SET hidden_at = '2026-01-01T00:00:00Z' WHERE user_id = 'c1'")
    await world.db.commit()
    await world.join("c1", "client", room)
    assert world.sio.errors() == ["DIRECT_HIDDEN"] and world.sio.entered == []
    world.sio.clear()
    await world.db.execute("UPDATE direct_chat_members SET hidden_at = NULL")
    await world.db.commit()
    await world.join("c1", "client", room)
    assert world.sio.errors() == [] and chat_id


async def test_join_marks_read_and_tells_the_users_other_tabs(world):
    room = await _new(world)
    await world.db.execute("UPDATE direct_chat_members SET unread_count = 3 WHERE user_id = 'c1'")
    await world.db.commit()
    await world.join("c1", "client", room)
    assert (await world.chat("a1", "c1"))[3] == 0
    assert (await world.one("SELECT last_read_at FROM direct_chat_members WHERE user_id = 'c1'"))[0]
    (update,) = _updates(world, "c1")
    assert update["chat"]["unread_count"] == 0 and update["chat"]["room_id"] == room
    assert _updates(world, "a1") == []   # el otro no se entera de que lo leiste por este canal


async def test_load_more_follows_the_access_rule(world):
    room = await _new(world)
    first = await world.add_message(room, "a1", "uno", created_at="2026-01-01T10:00:00Z")
    last = await world.add_message(room, "a1", "dos", created_at="2026-01-01T10:01:00Z")
    sid = world.session("c1", "client")
    await events.on_message_load_more(NS, sid, {"room_id": room, "before_id": last})
    (more, _k), = world.sio.of("message:history_more")
    assert [m["id"] for m in more["messages"]] == [first]
    world.sio.clear()
    sid = world.session("a2", "admin")
    await events.on_message_load_more(NS, sid, {"room_id": room, "before_id": last})
    assert world.sio.errors() == ["FORBIDDEN_ROOM"] and world.sio.of("message:history_more") == []


# ---------------------------------------------------------------------------
# message:send
# ---------------------------------------------------------------------------

async def test_send_updates_the_inbox_and_notifies_the_other(world):
    room = await _new(world)
    await world.send("a1", "admin", room, "  hola   mundo ")
    assert world.sio.errors() == []
    (msg,) = world.sio.to_room("message:new", room)
    assert msg["content"] == "  hola   mundo " and msg["user_id"] == "a1"
    assert await world.one(
        "SELECT last_message_sender_id, last_message_preview, last_message_type FROM direct_chats WHERE room_id = ?", (room,),
    ) == ("a1", "hola mundo", "text")
    assert (await world.one("SELECT last_message_at FROM direct_chats WHERE room_id = ?", (room,)))[0] == msg["created_at"]
    # No leido solo para el otro
    assert (await world.chat("a1", "c1"))[2:4] == (0, 1)
    # direct:updated a los dos (el remitente para sus otras pestanas), cada uno con su resumen
    assert _updates(world, "c1")[0]["chat"]["unread_count"] == 1 and _updates(world, "c1")[0]["chat"]["other"]["id"] == "a1"
    assert _updates(world, "a1")[0]["chat"]["unread_count"] == 0 and _updates(world, "a1")[0]["chat"]["other"]["id"] == "c1"
    assert [d for d, k in world.sio.of("message:notify") if k["room"] == "user:c1"] == [{"room_id": room}]
    assert [k["room"] for d, k in world.sio.of("message:notify")] == ["user:c1"]
    # Otro mensaje: suma
    await world.send("a1", "admin", room, "otra vez")
    assert (await world.chat("a1", "c1"))[3] == 2
    # El cliente responde: el que suma es el staff
    await world.send("c1", "client", room, "gracias")
    assert (await world.chat("a1", "c1"))[2:4] == (1, 2)


async def test_send_rejections(world):
    room = await _new(world)

    async def attempt(uid, role, target=room):
        world.sio.clear()
        await world.send(uid, role, target, "hola")
        return world.sio.errors()

    # Sin acceso: ajenos y un client con un id arbitrario
    assert await attempt("a2", "admin") == ["FORBIDDEN_ROOM"]
    assert await attempt("g1", "agent") == ["FORBIDDEN_ROOM"]
    assert await attempt("c1", "client", "direct:c1:c2") == ["FORBIDDEN_ROOM"]
    assert await attempt("c1", "client", "direct:c1:inventado") == ["FORBIDDEN_ROOM"]
    # Bloqueado
    await world.set_user("c1", banned=1)
    assert await attempt("c1", "client") == ["USER_BANNED"]
    await world.set_user("c1", banned=0)
    # Remitente desactivado con el socket aun abierto
    await world.set_user("c1", is_active=0)
    assert await attempt("c1", "client") == ["USER_INACTIVE"]
    # Destinatario desactivado
    assert await attempt("a1", "admin") == ["TARGET_INACTIVE"]
    await world.set_user("c1", is_active=1)
    # Cerrado: nadie envia, ni el staff
    await world.db.execute("UPDATE direct_chats SET status = 'closed'")
    await world.db.commit()
    assert await attempt("a1", "admin") == ["DIRECT_CLOSED"]
    assert await attempt("c1", "client") == ["DIRECT_CLOSED"]
    await world.db.execute("UPDATE direct_chats SET status = 'open'")
    # Oculto para el remitente
    await world.db.execute("UPDATE direct_chat_members SET hidden_at = '2026-01-01T00:00:00Z' WHERE user_id = 'c1'")
    await world.db.commit()
    assert await attempt("c1", "client") == ["DIRECT_HIDDEN"]
    # Nada se guardo
    assert await world.rows("SELECT COUNT(*) FROM messages") == [(0,)]
    assert (await world.chat("a1", "c1"))[2:4] == (0, 0)
    assert world.sio.of("message:new") == [] and world.sio.of("direct:updated") == []


async def test_a_closed_chat_that_is_also_hidden_reports_hidden_first_for_the_hider(world):
    room = await _new(world)
    await world.db.execute("UPDATE direct_chats SET status = 'closed'")
    await world.db.execute("UPDATE direct_chat_members SET hidden_at = '2026-01-01T00:00:00Z' WHERE user_id = 'c1'")
    await world.db.commit()
    await world.send("c1", "client", room, "hola")
    assert world.sio.errors() == ["DIRECT_HIDDEN"]


async def test_staff_writing_makes_a_deleted_chat_reappear_for_the_client(world):
    room = await _new(world)
    chat_id = (await world.chat("a1", "c1"))[0]
    # El client la borra: no la ve y no puede escribir
    await world.db.execute("UPDATE direct_chat_members SET hidden_at = '2026-01-01T00:00:00Z' WHERE user_id = 'c1'")
    await world.db.commit()
    await world.send("c1", "client", room, "yo no puedo")
    assert world.sio.errors() == ["DIRECT_HIDDEN"]
    world.sio.clear()
    # El staff escribe: el MISMO chat reaparece, con 1 no leido y avisando por direct:updated
    await world.send("a1", "admin", room, "volvi")
    assert world.sio.errors() == []
    assert (await world.chat("a1", "c1")) == (chat_id, "open", 0, 1, False, False)
    (update,) = _updates(world, "c1")
    assert update["chat"]["id"] == chat_id and update["chat"]["unread_count"] == 1
    assert await world.rows("SELECT COUNT(*) FROM direct_chats") == [(1,)]
    # Y ahora si puede responder
    world.sio.clear()
    await world.send("c1", "client", room, "ahora si")
    assert world.sio.errors() == []


async def test_hidden_chat_for_the_sender_does_not_unhide_by_itself_but_the_other_one_does(world):
    room = await _new(world)
    await world.db.execute("UPDATE direct_chat_members SET hidden_at = '2026-01-01T00:00:00Z' WHERE user_id = 'a1'")
    await world.db.commit()
    await world.send("a1", "admin", room, "no deberia")
    assert world.sio.errors() == ["DIRECT_HIDDEN"]
    await world.send("c1", "client", room, "el cliente escribe")
    assert (await world.chat("a1", "c1"))[4:] == (False, False)     # reaparece para el staff
    assert (await world.chat("a1", "c1"))[2] == 1


async def test_notify_skips_inactive_and_banned_recipients(world):
    room = await _new(world)
    await world.set_user("c1", banned=1)
    # c1 bloqueado no recibe aviso (y tampoco puede... el remitente es el staff)
    await world.send("a1", "admin", room, "uno")
    assert world.sio.of("message:notify") == []
    await world.set_user("c1", banned=0)
    await world.send("a1", "admin", room, "dos")
    assert [k["room"] for d, k in world.sio.of("message:notify")] == ["user:c1"]


async def test_image_only_messages_have_no_preview(world):
    room = await _new(world)
    await world.send("a1", "admin", room, "", "image")
    assert await world.one("SELECT last_message_preview, last_message_type FROM direct_chats") == (None, "image")


async def test_other_rooms_are_untouched_by_the_direct_machine(world):
    await world.send("c1", "client", "general", "hola general")
    assert world.sio.errors() == []
    assert [d["content"] for d in world.sio.to_room("message:new", "general")] == ["hola general"]
    assert world.sio.of("direct:updated") == []


# ---------------------------------------------------------------------------
# typing
# ---------------------------------------------------------------------------

async def test_typing_in_a_direct_only_for_participants(world):
    room = await _new(world)
    sid = world.session("a1", "admin")
    await events.on_typing_start(NS, sid, {"room_id": room})
    assert [d for d, k in world.sio.of("typing") if k["room"] == room] == [{"room_id": room, "username": "boss", "active": True}]
    world.sio.clear()
    for uid, role in (("a2", "admin"), ("c2", "client")):
        await events.on_typing_start(NS, world.session(uid, role), {"room_id": room})
    await events.on_typing_start(NS, world.session("c1", "client"), {"room_id": "direct:c1:c2"})
    assert world.sio.of("typing") == []
    # Oculto: tampoco
    await world.db.execute("UPDATE direct_chat_members SET hidden_at = '2026-01-01T00:00:00Z' WHERE user_id = 'c1'")
    await world.db.commit()
    await events.on_typing_start(NS, world.session("c1", "client"), {"room_id": room})
    assert world.sio.of("typing") == []


# ---------------------------------------------------------------------------
# message:delete (admin)
# ---------------------------------------------------------------------------

async def test_admin_deletes_messages_only_in_directs_they_take_part_in(world):
    room = await _new(world)
    first = await world.add_message(room, "a1", "primero", created_at="2026-01-01T10:00:00Z")
    last = await world.add_message(room, "c1", "ultimo", created_at="2026-01-01T10:01:00Z")
    await world.db.execute("UPDATE direct_chats SET last_message_preview = 'ultimo', last_message_sender_id = 'c1'")
    await world.db.commit()
    # Un admin ajeno: FORBIDDEN_ROOM, y el mensaje sigue
    await events.on_message_delete(NS, world.session("a2", "admin"), {"message_id": last, "room_id": room})
    assert world.sio.errors() == ["FORBIDDEN_ROOM"]
    assert await world.rows("SELECT COUNT(*) FROM messages") == [(2,)]
    world.sio.clear()
    # El admin participante si; la vista previa se recalcula
    await events.on_message_delete(NS, world.session("a1", "admin"), {"message_id": last, "room_id": room})
    assert world.sio.errors() == [] and [d["message_id"] for d in world.sio.to_room("message:deleted", room)] == [last]
    assert await world.one("SELECT last_message_preview, last_message_sender_id FROM direct_chats") == ("primero", "a1")
    assert _updates(world, "c1")[-1]["chat"]["last_message_preview"] == "primero"
    # Un agente o un client no moderan
    for uid, role in (("g1", "agent"), ("c1", "client")):
        world.sio.clear()
        await events.on_message_delete(NS, world.session(uid, role), {"message_id": first, "room_id": room})
        assert world.sio.errors() == ["FORBIDDEN"]


# ---------------------------------------------------------------------------
# direct:open ya no existe
# ---------------------------------------------------------------------------

async def test_direct_open_event_is_gone():
    assert "direct:open" not in events.sio.handlers.get("*", {})
    assert not hasattr(events, "on_direct_open")
    # Tampoco queda ningun handler que lo escuche en el registro de Socket.IO (ni el de room:opened que emitia)
    assert all("room:opened" not in str(h) for h in events.sio.handlers.get("*", {}).values())


# ---------------------------------------------------------------------------
# Entregas diferidas
# ---------------------------------------------------------------------------

async def test_a_delayed_test_message_is_not_delivered_if_the_chat_closed_meanwhile(world, monkeypatch):
    room = await _new(world)

    async def fake_sleep(seconds):
        # Mientras "espera", el staff cierra el chat
        await world.db.execute("UPDATE direct_chats SET status = 'closed'")
        await world.db.commit()

    monkeypatch.setattr(events.asyncio, "sleep", fake_sleep)
    await world.send("a1", "admin", room, "/testnotify 5 hola luego")
    await asyncio.gather(*list(events._pending_deliveries))
    assert world.sio.to_room("message:new", room) == []
    assert await world.rows("SELECT COUNT(*) FROM messages") == [(0,)]


async def test_testnotify_in_a_direct_counts_as_unread_for_both(world, monkeypatch):
    room = await _new(world)

    async def fake_sleep(seconds):
        return None

    monkeypatch.setattr(events.asyncio, "sleep", fake_sleep)
    await world.send("a1", "admin", room, "/testnotify 1 simulado")
    await asyncio.gather(*list(events._pending_deliveries))
    (msg,) = world.sio.to_room("message:new", room)
    assert msg["user_id"] == "sim:user"
    assert await world.one("SELECT last_message_sender_id FROM direct_chats") == ("sim:user",)
    assert (await world.chat("a1", "c1"))[2:4] == (1, 1)
