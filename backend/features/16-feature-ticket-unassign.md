# 16 - Desasignar un ticket - Backend

> **Feature ID:** b16
> **Contraparte:** `frontend/features/16-feature-ticket-actions-panel.md` (f16)
> **Dependencias:** b11, b14
> **Estado:** pendiente
> **Origen:** pedido del usuario (2026-11-18): si un ticket ya tiene a alguien asignado solo se puede **desasignar**, y solo
> un admin o el propio agente asignado (un agente puede desasignarse su ticket, no el de otro).

## 1. Endpoint

`DELETE /api/v1/tickets/{ticket_id}/agent`: quita al agente asignado (`agent_id = NULL`).

Reglas (primer fallo gana, en este orden):

| Codigo | HTTP | Cuando |
|---|---|---|
| `FORBIDDEN` | 403 | El rol del token no es admin ni agente (cliente). |
| `NOT_FOUND` | 404 | El ticket no existe en el proyecto, o es un agente al que el ticket no le es visible (misma regla de visibilidad que `PATCH`: agente con ticket de otro agente). |
| `NOT_ASSIGNED` | 409 | El ticket no tiene a nadie asignado. Sin cambios, sin evento. |
| `FORBIDDEN` | 403 | Es un agente y el asignado no es el. Solo admin desasigna a cualquiera. |
| `TICKET_FINAL` | 409 | El ticket esta en estado final (resuelto, cerrado, reembolso), igual criterio que `/assign`. |

Un agente con bloqueo vigente ya lo frena la guarda comun de REST (`USER_BANNED`), no hace falta repetirlo.
El rol que decide es el del token (igual que el resto de REST) y el admin se confirma como siempre por la guarda.
Exito: `200 {"ticket": ticket}` con `agent_id` y `agent_name` en `null`, `updated_at` refrescado, `emit_ticket_updated` una vez.
No cambia el estado, no crea marca de sistema ni mensajes.

## 2. Implementacion

- Reutilizar `update_ticket_fields` de `app/core/tickets.py` (agregar una forma explicita de limpiar el agente, por ejemplo
  `clear_agent=True`, sin que `agent_id=None` signifique dos cosas). El SQL sigue siendo uno solo, parametrizado y filtrado
  por `project_id`.
- Funcion `unassign_ticket(db, project_id, ticket_id, actor_id, actor_role)` en `app/core/tickets.py` que devuelve un
  resultado explicito (`ok`/`code`, sin `throw`) con las reglas de la tabla; el endpoint solo traduce a HTTP. Dejarla lista
  para que un futuro comando `/unassign` o la maquina de estados (b15) la reutilicen.
- `PATCH /tickets/{id}` NO cambia (sigue sin poder desasignar: `agent_id` ausente o nulo significa "sin cambio").
- Documentar en `app/guide.py` (EN y ES) y en el docstring del modulo `app/api/v1/tickets.py`.

## 3. Pruebas

En un archivo nuevo `tests/test_unassign_ticket.py` (reutilizar fixtures de `tests/test_support_chats.py` como hace
`tests/test_assign_command.py`): admin desasigna a cualquiera; agente se desasigna a si mismo; agente no puede desasignar a
otro (403, o 404 si el ticket no le es visible: probar el caso real segun la regla de visibilidad); cliente 403; ticket sin
agente 409 `NOT_ASSIGNED`; ticket final 409; ticket de otro proyecto 404; `ticket:updated` emitido una vez con `agent_id`
nulo y ninguna fila nueva en `messages`; el estado no cambia; el PATCH existente sigue pasando; asignar de nuevo despues de
desasignar funciona. Ademas agregar a `tests/test_assign_command.py` los dos casos que quedaron pendientes del review de b14
(un ticket real de otro proyecto da `TICKET_NOT_FOUND`; `TARGET_BANNED` precede a `IS_TICKET_OWNER` y a `TICKET_FINAL`).
Python 3.9, sin `throw`, sin em dash. Toda la suite verde.

**Estado real (2026-11-18):** implementado. `unassign_ticket` y `clear_agent` en core, `DELETE /tickets/{id}/agent`, guia EN/ES, `tests/test_unassign_ticket.py` y 2 casos pendientes de b14 en `tests/test_assign_command.py`. Pendiente de review.

**Nota de endurecimiento (2026-11-18):** el UPDATE de desasignar lleva la guarda parametrizada `AND agent_id = ?` con el agente
validado (`update_ticket_fields(..., clear_agent=True, expected_agent_id=...)`, siempre con `project_id`). Si afecta 0 filas no
se escribe nada, no se emite `ticket:updated` y se reevalua con el estado fresco: `NOT_ASSIGNED` 409 si ya nadie, `FORBIDDEN`,
`TICKET_FINAL` o `NOT_FOUND` segun corresponda, o `TICKET_CHANGED` 409 (nuevo) si otro agente fue asignado en medio.
Pruebas nuevas en `tests/test_unassign_ticket.py` (guarda directa, carrera simulada con monkeypatch y `DELETE /tickets/{id}`).
