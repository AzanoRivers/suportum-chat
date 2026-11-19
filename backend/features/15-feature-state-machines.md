# 15 - Maquinas de estados reutilizables (tickets y comandos) - Backend

> **Feature ID:** b15
> **Contraparte:** `frontend/features/15-feature-state-machines.md` (f15)
> **Dependencias:** b11, b12, b14 (y sus revisiones aprobadas). No se empieza hasta que b14 este aprobada.
> **Estado:** pendiente
> **Origen:** pedido del usuario (2026-11-18): que los estados y validaciones de los tickets y de los comandos pasen a
> maquinas de estados reutilizables, modulares y bien hechas (pueden ser dos maquinas separadas).

## 1. Problema actual

Las reglas estan repartidas y repetidas:
- Estados y permisos del ticket: `STATUSES`, `FINAL_STATUSES`, `STAFF_SETTABLE_STATUSES`, `STAFF_STATUS_ORDER` en
  `app/core/tickets.py`, mas validaciones sueltas en `PATCH /tickets/{id}` (`app/api/v1/tickets.py`),
  `is_room_closed_for_sender`, `register_room_message` (pending a open), `set_ticket_status`, `assign_from_command`.
- Comandos: `resolve_command` (`app/core/chat_commands.py`) decide si es comando, `events.py` valida pasos en `if` en cadena
  (`_run_action_command`, `_run_moderation_command`, `/assign`), cada uno con su orden de errores.
- Cambiar una regla obliga a tocar varios archivos, y el orden de los codigos de error solo existe en la cabeza de quien lo
  escribio.

## 2. Objetivo

1. Un **motor de maquinas de estados** pequeno, generico y puro (`app/core/machines/engine.py`), sin base de datos ni red.
2. Una **maquina del ciclo de vida del ticket** (`app/core/machines/ticket_machine.py`) que sea la unica fuente de verdad
   de estados, transiciones y permisos.
3. Una **maquina del proceso de un comando** (`app/core/machines/command_machine.py`) que sea la unica fuente de verdad del
   recorrido de un comando y del orden de sus validaciones, con la lista de pasos declarada por comando.
4. Una **tabla serializable** de la maquina del ticket (`to_dict()`) que se comparte con el frontend mediante un archivo de
   contrato verificado por pruebas en ambos lados (sin llamadas en tiempo de ejecucion, sin copiar a mano).

Comportamiento externo **identico**: mismos endpoints, mismos eventos, mismos codigos de error en el mismo orden. Todas las
pruebas existentes pasan sin modificarse (salvo imports). Es una refactorizacion con pruebas nuevas, no una feature visible.

## 3. Motor (`engine.py`)

- Tipos genericos con `typing` de Python 3.9 (`Generic`, `TypeVar`, `Optional`, `Union`; nunca `X | None`). Dataclasses
  congeladas. Cero `throw`: toda operacion devuelve un resultado explicito (`Allowed(target)` o `Denied(code)`).
- `Machine(name, states, initial, transitions)`. `Transition(source, event, target, guards=(), label=None)`, donde `source`
  puede ser un estado, un conjunto de estados o `ANY`, y `target` un estado o una funcion pura `(ctx, payload) -> estado`
  (para eventos como "cambiar a X" cuyo destino viene del evento).
- `Guard`: funcion pura `(ctx, payload) -> Optional[str]` que devuelve `None` si pasa o un codigo de error si no. Las guardas
  de una transicion se evaluan **en orden** y el primer fallo gana (el orden declarado es el contrato de errores).
- API: `can(state, event, ctx, payload=None) -> Decision`, `fire(...) -> Decision` (igual pero devuelve el estado
  siguiente), `allowed_events(state, ctx)`, `states`, `to_dict()` (estados, eventos, transiciones, nombres de guardas),
  `describe()` para depurar. Estados finales declarables (`final=True`).
- Efectos secundarios NO viven en la maquina: la maquina decide, el llamador ejecuta (SQL, emits). Asi es testeable sin
  base de datos y reutilizable por REST y por sockets.
- Si una guarda necesita datos de la base (el ticket, el usuario destino, un bloqueo), esos datos se cargan antes en un
  objeto de contexto por un adaptador asincrono (`app/core/machines/facts.py`, funciones `load_ticket_facts`,
  `load_command_facts`), y las guardas solo leen ese contexto. Las guardas jamas hacen IO.

## 4. Maquina del ticket (`ticket_machine.py`)

Estados: `pending`, `open`, `processing`, `priority`, `error`, `refund`, `resolved`, `closed` (finales: `resolved`,
`closed`, `refund`). Eventos y reglas (todas las que existen hoy, sin inventar nuevas):

| Evento | Quien | Reglas / guardas | Resultado |
|---|---|---|---|
| `create` | cliente o staff | limite de 3 chats activos del dueno (`SUPPORT_LIMIT_REACHED`), usuario no bloqueado | estado inicial `pending` |
| `staff_reply` (mensaje de staff distinto del dueno, o simulado `/testadmin`) | staff | solo transiciona si el estado es `pending` | `pending` a `open`; otros estados sin cambio |
| `set_status(target)` | staff | `target` en `STAFF_SETTABLE_STATUSES` (no `pending`), staff con acceso al ticket, agente solo si el ticket es suyo o sin asignar, dueno no puede | `target` |
| `assign(user)` | admin (comando) o staff (PATCH, alineado con /assign por b17) | orden de la spec b14 seccion 2: `FORBIDDEN`, `NOT_A_SUPPORT_CHAT`, `TICKET_NOT_FOUND`, `INVALID_ARGS`, `USER_NOT_FOUND`/`AMBIGUOUS_USER`, `NOT_STAFF`, `USER_INACTIVE`, `TARGET_BANNED`, `IS_TICKET_OWNER`, `TICKET_FINAL`, `ALREADY_ASSIGNED`. `PATCH` con `agent_id` (evento `staff_assign`) aplica tras sus reglas propias (`FORBIDDEN`, `USER_NOT_FOUND`) las de `/assign` en el mismo orden relativo: `TARGET_BANNED`, `IS_TICKET_OWNER`, `TICKET_FINAL`, `ALREADY_ASSIGNED` (feature b17, antes era mas laxo) | sin cambio de estado, cambia el agente |
| `owner_message` | dueno | bloqueado si el estado es final (`TICKET_CLOSED`) | sin cambio |

Funciones de consulta derivadas de la maquina (reemplazan las constantes sueltas): `is_final(state)`,
`settable_statuses()`, `order()`, `owner_can_write(state)`. `STATUSES`, `FINAL_STATUSES`, `ACTIVE_STATUSES`,
`STAFF_SETTABLE_STATUSES` y `STAFF_STATUS_ORDER` pasan a derivarse de la maquina (se pueden dejar como alias de solo
lectura para no tocar imports). `PATCH /tickets/{id}`, `set_ticket_status`, `assign_ticket`, `assign_from_command`,
`is_room_closed_for_sender` y `register_room_message` consultan la maquina en vez de comparar estados a mano.

## 5. Maquina del comando (`command_machine.py`)

Recorrido de un mensaje de texto del usuario: `received` a `resolved` (es un comando de ese rol) o `literal` (se envia como
texto normal) a `authorized` a `validated` a `executed`, con `rejected(code)` como salida de cualquier paso. Estados
terminales: `literal`, `executed`, `rejected`.

- `resolve_command` y su regla de "texto normal" (sin argumento, diferido invalido, rol no autorizado) pasan a ser las
  guardas del paso `received a resolved` (si la guarda dice "no aplica" el destino es `literal`, no un error).
- Cada `ChatCommand` declara su lista ordenada de **pasos de validacion** (`steps=(...)`), cada uno una guarda con nombre y el
  codigo que devuelve. `/assign`, `/ban`, `/unban` y `/changestatus` usan esa declaracion: el orden de la tabla de b14
  queda en un solo lugar, igual que el de `/ban`. Pasos reutilizables comunes: `require_active_admin`, `require_ticket_room`,
  `require_ticket_exists`, `require_single_token`, `resolve_target_user`, `require_staff_target`, etc.
- `events.py` pasa de cadenas de `if` a: resolver, cargar hechos, `fire`, y segun la decision ejecutar la accion o emitir
  `command:result` con el codigo. Los comandos de mensaje (`/test*`) siguen el mismo recorrido con la accion "entregar".
- `to_dict()` del catalogo de comandos (nombre, solo admin, tipo de sala permitido, argumentos) se usa para generar la
  descripcion de `app/guide.py` en vez de repetirla a mano.

## 6. Contrato con el frontend

- `tools` o prueba: `tests/test_machine_contract.py` genera `ticket_machine.to_dict()` y lo compara con el archivo
  `frontend/packages/suportum-chat/src/lib/machines/ticketMachine.contract.json`. Si difieren, la prueba falla e indica el
  comando para regenerarlo (`python -m app.core.machines.export_contract`). El archivo se commitea.
- El script de exportacion no toca la base de datos ni el servidor.

## 7. Pruebas

- `tests/test_machines_engine.py`: motor con una maquina de juguete (guardas en orden, primer fallo gana, origen `ANY`,
  destino calculado, `allowed_events`, estados finales, nada lanza, `to_dict` estable).
- `tests/test_ticket_machine.py`: **matriz exhaustiva** estado x evento x rol (tabla parametrizada) contra el
  comportamiento actual; `pending` a `open` solo con respuesta del staff; finales bloquean al dueno y la asignacion.
- `tests/test_command_machine.py`: recorrido por cada comando y rol, orden de errores de `/assign`, `/ban`, `/unban`,
  `/changestatus`, literal vs comando, diferido invalido.
- `tests/test_machine_contract.py` como en la seccion 6.
- Toda la suite existente verde sin cambios de aserciones. Python 3.9, sin `throw`, sin em dash.

## 8. Fuera de alcance

- Cambiar reglas de negocio, agregar estados o comandos nuevos, persistir historial de transiciones.
- Librerias externas de maquinas de estados (el motor es propio y de unas pocas decenas de lineas por ser puro).

## Estado de implementacion (real)

- 2026-11-18: implementada y verificada por el Implementer (pendiente de revision). Motor, maquina del ticket (incluida la desasignacion de b16), maquina de comandos, adaptadores de hechos, exportador y archivo de contrato listos; REST y sockets consultan las maquinas con comportamiento externo identico. Suite completa en verde: 2675 pruebas (215 previas sin cambiar aserciones, mas las nuevas de motor, ticket, comandos y contrato). Sin commit.
