# 14 - Comando /assign para asignar un ticket - Backend

> **Feature ID:** b14
> **Contraparte:** `frontend/features/14-feature-ticket-assign-command.md` (f14)
> **Dependencias:** b11 (chats de Soporte), b12 (comandos de accion)
> **Estado:** pendiente
> **Origen:** pedido del usuario (2026-11-18): un comando que solo sirva dentro del chat de un ticket para asignarlo a un
> admin o agente, con validaciones que eviten ambiguedades. El usuario escribio "/assing": se implementa como **`/assign`**
> (ortografia correcta). No se agrega alias para no abrir ambiguedades.

## 1. Comando

`/assign <usuario>` ejecutado en `ticket:{id}`. Es un comando de **accion** (como `/changestatus`): no publica mensaje, no lo
frena el cierre del chat, responde con `command:result` solo a quien lo ejecuto y emite `ticket:updated` a la sala del
ticket y al dueno (igual que el PATCH).

- Registro: `ChatCommand(name="assign", admin_only=True, action=True, argument_optional=True)`. Solo admin, como el resto de
  comandos de accion. `argument_optional=True` para que un `/assign` a medias no se publique y responda con el error de uso.
- Usuario: un solo token (nombre de usuario o correo, sin distinguir mayusculas, misma resolucion que `/ban`:
  `resolve_user`, con `AMBIGUOUS_USER` salvo una unica coincidencia exacta de mayusculas).
- Fuera de un ticket (general, directo): `NOT_A_SUPPORT_CHAT`. El cliente ni siquiera lo ofrece fuera de tickets.

## 2. Validaciones (orden fijo, primer fallo gana)

| Codigo | Cuando |
|---|---|
| `FORBIDDEN` | El actor ya no es admin activo segun la base ahora (`is_active_admin`, se relee, no se confia en el rol del socket). |
| `NOT_A_SUPPORT_CHAT` | La sala no es `ticket:`. |
| `TICKET_NOT_FOUND` | El ticket no existe en el proyecto. |
| `INVALID_ARGS` | Sin argumento o mas de una palabra. |
| `USER_NOT_FOUND` | Nadie coincide en el proyecto. |
| `AMBIGUOUS_USER` | Varias coincidencias sin una unica exacta. |
| `NOT_STAFF` | El destino es cliente: solo se asigna a admin o agente. |
| `USER_INACTIVE` | La cuenta esta desactivada. |
| `TARGET_BANNED` | El destino es un agente con bloqueo vigente (un agente bloqueado no puede hacer nada). Un admin no puede estar bloqueado. |
| `IS_TICKET_OWNER` | El destino es el dueno (cliente) del ticket: un ticket no se asigna a quien lo abrio. |
| `TICKET_FINAL` | El ticket esta en estado final (resuelto, cerrado, reembolso): primero se cambia el estado con `/changestatus`. |
| `ALREADY_ASSIGNED` | El destino ya es el agente asignado. Sin cambios, sin evento. |

Exito: `UPDATE tickets SET agent_id = ?, updated_at = ...`, `command:result {command: "assign", ok: true, user: <username>,
role: <agent|admin>}` y `emit_ticket_updated`. Reasignar a otra persona esta permitido (reemplaza al anterior). No hay
`/unassign` en esta feature. No cambia el estado del ticket ni crea marca de sistema.
Reutiliza las consultas y la emision que ya usa `PATCH /tickets/{id}`: extraer una funcion compartida
(por ejemplo `assign_ticket` en `app/core/tickets.py`) y que el endpoint y el comando la usen, sin duplicar el SQL.

## 3. Endpoint de ayuda para el cliente

`GET /api/v1/tickets/assignees` (declarar **antes** de `/{ticket_id}` para que no lo capture): solo admin (otro rol 403
`FORBIDDEN`). Devuelve `{ "assignees": [{ "id", "username", "role" }] }` con admins y agentes **activos** del proyecto, sin
agentes con bloqueo vigente, ordenados por rol (admin primero) y luego nombre sin distinguir mayusculas. Nada mas (sin
correo, sin datos de bloqueo). Lo usa el tooltip de `/assign` para listar a quien se puede asignar. Contiene a quien ya esta
asignado (el cliente lo marca).

## 4. Documentacion y pruebas

- `app/guide.py`: comando, codigos de resultado y endpoint nuevo, igual que `/ban`.
- `app/core/chat_commands.py`: docstring del modulo con `/assign`.
- Pruebas (pytest, en `tests/test_support_chats.py` o un archivo nuevo `tests/test_assign_command.py`): resolucion del comando
  (admin si, cliente/agente literal, `/assign` a medias se resuelve); exito con username y con correo; reasignacion;
  cada codigo de la tabla; ticket cerrado; ejecutar en general y en directo; `ticket:updated` emitido y ninguna fila de
  `messages` creada; actor degradado a no admin tras conectarse; endpoint `assignees` (admin ok, agente/cliente 403,
  excluye inactivos, clientes y agentes bloqueados, orden); y que el PATCH existente sigue pasando.
- Python 3.9 (typing `Optional`), sin `throw`, sin em dash.

**Estado real (2026-11-18):** implementado. Comando `assign`, `GET /tickets/assignees`, funcion compartida `update_ticket_fields`/`assign_ticket` en `app/core/tickets.py`, guia y 26 pruebas nuevas en `tests/test_assign_command.py`. Suite completa: 196 pruebas pasan.
