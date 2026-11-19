# 15 - Maquinas de estados reutilizables (tickets, comandos y compositor) - Frontend

> **Feature ID:** f15
> **Contraparte:** `backend/features/15-feature-state-machines.md` (b15), donde esta el diseno del motor y las reglas.
> **Dependencias:** f11, f12, f13, f14 (aprobadas) y b15
> **Estado:** pendiente
> **Origen:** pedido del usuario (2026-11-18): maquinas de estados reutilizables y modulares para tickets y comandos.

## 1. Problema actual

- Estados y permisos del ticket duplicados en `store/ticketStore.ts` (`FINAL_TICKET_STATUSES`, `STAFF_TICKET_STATUSES`,
  `ALL_TICKET_STATUSES`) y en `lib/ticketView.ts` (lista literal de estados no finales, a proposito para que los tests de
  node no arrastren `lib/api`).
- `organisms/TicketActions.tsx` ofrece todos los estados sin saber cuales son validos ni si el ticket ya es final.
- Comandos: disponibilidad por rol y sala en `lib/chatCommands.ts`, tokenizado en `lib/commandTokens.ts`, modo del tooltip
  (comandos, argumentos, lista de asignables de f14) decidido con condiciones sueltas en `MessageInput`/`ChatPanel`.

## 2. Objetivo

1. **Motor generico** en TypeScript (`src/lib/machines/engine.ts`), puro, sin React ni stores ni `lib/api` (importable desde
   `node --test`), con la misma forma que el backend: `createMachine`, `can`, `fire`, `allowedEvents`, resultado
   `{ ok: true, target } | { ok: false, code }`, guardas ordenadas, primer fallo gana, sin `throw`.
2. **Maquina del ticket** (`ticketMachine.ts`) construida a partir de `ticketMachine.contract.json`, el archivo que genera
   el backend (ver b15 seccion 6). Reemplaza las constantes duplicadas: `ticketStore` y `ticketView` derivan de ella
   (`isFinal`, `settableStatuses`, `activeStatuses`). Se elimina la lista literal de `ticketView.ts`.
3. **Maquina del compositor** (`composerMachine.ts`): estados del campo de texto: `idle` (texto normal), `command_name`
   (escribiendo `/xx`, sugerencias de comandos), `command_args` (comando reconocido, argumentos con colores),
   `assignee_pick` (tooltip de asignables de `/assign`), `ready` (comando completo y valido para enviar). Eventos:
   cambio de texto, seleccion de sugerencia, cambio de sala o rol, resultado del servidor. Reemplaza las condiciones sueltas
   de `MessageInput`/`ChatPanel` y concentra: que comandos estan disponibles (`getAvailableCommands`), cuando se muestra
   cada tooltip y cuando se bloquea el envio. Reutiliza `tokenizeCommandInput` y `parseAssignQuery` como funciones puras.
4. **UI consistente con la maquina**:
   - `TicketActions`: solo muestra los estados a los que la maquina permite pasar desde el actual y oculta o deshabilita lo
     que no (por ejemplo asignar en un ticket final).
   - `TicketFilters`/`ticketView`: los estados activos por defecto salen de la maquina.
   - `/assign`: el tooltip puede marcar de antemano a quienes no se pueden asignar (cuando el dato esta disponible).

El comportamiento visible no cambia salvo que `TicketActions` deja de ofrecer acciones que el servidor rechazaria.

## 3. Reglas

- Atomico estricto: el motor y las maquinas viven en `src/lib/machines/` (sin React). Los hooks (`useComposerMachine`) son
  la unica capa que usa `useReducer`/`useState` para conectarlas a React.
- Cero `style={{}}` (salvo `--x`), sin `any`, sin `throw`, sin em dash, selectores bajo el prefijo.
- El JSON de contrato se importa con la opcion `resolveJsonModule` ya activa o se agrega al `tsconfig` si falta; los tests
  de node lo importan con `with { type: 'json' }` o lo leen con `fs`.
- No tocar el backend desde esta feature.

## 4. Pruebas

- `tests/machinesEngine.test.mts`: mismas propiedades que el motor de Python (orden de guardas, `ANY`, destino calculado,
  nada lanza, `toDict` estable).
- `tests/ticketMachine.test.mts`: la maquina generada coincide con el contrato, `settableStatuses`/`isFinal`/`activeStatuses`
  coinciden con los valores historicos (8 estados, 3 finales, sin `pending` en los asignables por el staff), y la matriz
  estado x evento de lectura.
- `tests/composerMachine.test.mts`: secuencias de texto (`hola`, `/`, `/as`, `/assign `, `/assign an`, `/ban ana 7 x`,
  `/assign ana`) por rol y sala (general, directo, ticket) y el modo resultante; cambiar de sala resetea.
- Se conservan y deben seguir pasando `commandTokens`, `assignees`, `ticketView`, `ticketViewStore`, `retry`, `dayLabel`,
  `notificationStore` (con aserciones iguales).
- `pnpm typecheck`, `pnpm build`, `pnpm test`, paridad i18n es/en.
- Prueba manual pendiente (usuario): tooltips de comandos y de `/assign`, `TicketActions` con tickets en cada estado.

## Estado de implementacion (real)

- 2026-11-18: implementada y verificada por el Implementer (pendiente de revision). Motor (`lib/machines/engine.ts`), maquina del ticket desde el contrato (`ticketMachine.ts`), maquina del compositor (`composerMachine.ts`) y hook delgado `useComposerMachine`. `ticketStatuses`, `ticketView`, `ticketActions`, `TicketActions`, `MessageInput` y `ChatPanel` migrados a las maquinas (sin lista literal de estados activos). Typecheck, build y 227 pruebas en verde (177 previas sin cambiar aserciones, mas 50 nuevas). Sin commit. Pendiente: prueba manual del usuario (tooltips de comandos y de `/assign`, `TicketActions` con tickets en cada estado).
- 2026-11-18 (b17): `staff_assign` alineado con `/assign`. El contrato JSON se regenero. En `ticketMachine.ts` las guardas `target_not_owner` y `not_already_assigned` se deciden en el cliente con `payload.agent_id` (ya no son solo del servidor). `actionErrorKey` y los textos i18n es/en cubren `TARGET_BANNED`, `IS_TICKET_OWNER` y `ALREADY_ASSIGNED`. `assignmentAction` oculta Asignarme al agente dueno del ticket. `assignTicket` en `useTickets.ts` ya devuelve el codigo del servidor sin cambios. Pruebas nuevas en `ticketMachine.test.mts` y `ticketActions.test.mts` (230 en verde).
