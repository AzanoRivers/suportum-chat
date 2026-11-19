# 17 - Alinear PATCH /tickets/{id} agent_id con /assign - Backend

> **Feature ID:** b17
> **Contraparte:** sin spec frontend propia, ver nota en `frontend/features/15-feature-state-machines.md`
> **Dependencias:** b14, b15, b16
> **Estado:** implementada
> **Origen:** la spec b15 dejo `PATCH` con `agent_id` (evento `staff_assign`) mas laxo que `/assign`. Esta feature los iguala.

## 1. Regla

El evento `staff_assign` de la maquina del ticket (`app/core/machines/ticket_machine.py`) conserva sus reglas previas y
suma las de `assign`, reutilizando las mismas guardas (`G_T_NOT_BANNED`, `G_T_NOT_OWNER`, `G_FINAL`, `G_NOT_ALREADY`).
Como depende de si el estado es final, se declara en dos transiciones (origen final y origen activo).

Orden de errores (primer fallo gana):

| Codigo | HTTP | Cuando |
|---|---|---|
| `FORBIDDEN` | 403 | No es staff, o es un agente y pide asignar a otro. |
| `NOT_FOUND` | 404 | El ticket no existe o un agente no lo ve. |
| `USER_NOT_FOUND` | 404 | El destino no existe, no es staff o esta inactivo (igual que antes). |
| `TARGET_BANNED` | 403 | El destino es un agente con bloqueo vigente. |
| `IS_TICKET_OWNER` | 409 | El destino es el dueno del ticket (tambien si un agente dueno intenta autoasignarse). |
| `TICKET_FINAL` | 409 | El ticket esta en estado final. |
| `ALREADY_ASSIGNED` | 409 | El destino ya es el agente asignado. |

Mapeo HTTP en `TICKET_DENIAL_STATUS` (`app/api/v1/tickets.py`): 409 para los conflictos de estado
(`IS_TICKET_OWNER`, `TICKET_FINAL`, `ALREADY_ASSIGNED`, como `SUPPORT_LIMIT_REACHED` y el DELETE de b16) y 403 para
`TARGET_BANNED` (misma familia que `USER_BANNED`).

## 2. Con status y agent_id juntos

Se validan ambos eventos (`set_status` y `staff_assign`) contra el estado actual del ticket antes de escribir.
Si cualquiera falla no se escribe nada. Un PATCH solo con `status` no cambia (los finales se pueden reabrir).
Reasignar a un agente distinto del actual sigue permitido.

## 3. Archivos

- `app/core/machines/ticket_machine.py`, `app/api/v1/tickets.py`, `app/guide.py` (EN y ES).
- Contrato regenerado: `python -m app.core.machines.export_contract` (y `--check`).
- Frontend: `ticketMachine.ts`, `ticketActions.ts`, i18n es/en.

## 4. Pruebas

- `tests/test_patch_assign_alignment.py`: cada regla por HTTP, orden, sin escritura parcial, PATCH solo status igual.
- `tests/test_ticket_machine.py`: matriz de `staff_assign` actualizada y orden de errores.
- `tests/test_unassign_ticket.py::test_final_tickets_are_rejected`: antes reasignaba al mismo agente por PATCH con la politica laxa.
