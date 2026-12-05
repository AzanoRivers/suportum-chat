# 26 - Ejecucion de la orden: tiempo estimado, estado de pago y detalles adicionales - Frontend

> **Feature ID:** f26
> **Contraparte:** `backend/features/25-feature-order-execution.md` (b25)
> **Origen:** pedido del usuario (2026-12-04), puntos 3.2, 3.3 y 3.4.

## 1. Tiempo estimado
- En el detalle (`OrderDetail`) y en la tarjeta (`OrderCard`): "Entrega estimada" con fecha y tiempo restante (reutilizar
  `relativeTime` y `useMinuteClock`); si ya paso y la orden no esta completada, marca de "retrasada" (distinta de la de vencida
  de `due_at`). Visible para los tres roles.
- Edicion solo para agent y admin: control estilizado (fecha y hora, mas atajos "En 2 horas, 1 dia, 3 dias, 1 semana"), boton
  "Quitar". El client no ve el control. Tambien en el formulario de creacion de ordenes del staff.
- Orden por "Entrega estimada" en el menu de orden y en la consulta (`sort=estimated`).

## 2. Estado de pago (solo staff)
- Etiqueta en detalle y tarjeta, SOLO para agent y admin (el client no lo ve ni recibe el dato): Pagado, Pagado parcial,
  Anulado, Pago menor, Pago mayor, Retenido, con colores propios del sistema de tokens (no reutilizar los de estado de orden).
- Edicion solo admin. Para `voided` y `held` basta un selector; los demas estados que mueven dinero se hacen por el flujo de
  pago de f27 (aqui dejar el punto de enlace, no implementarlo). Filtro nuevo "Pago" en `OrderFilters` solo para staff, con
  `FilterRow`, y el parametro `payment_state` en `orderQuery`.

## 3. Detalles adicionales
- Seccion "Detalles adicionales" en `OrderDetail` visible para client (sus ordenes), agent y admin: lista de pares etiqueta y valor,
  como texto (nunca HTML), con boton "Editar" para los tres roles, siempre disponible. El editor: filas dinamicas (agregar,
  quitar, reordenar opcional), contadores (60 y 500), maximo 20, guardado con `PATCH` y estado de error generico.
- Tambien en el formulario de crear orden (`OrderCreateForm`) como seccion opcional plegable.
- Que no se confunda con los datos bloqueados de la orden de pago (`details`): mostrarlos en bloques separados y rotulados.
- Actualizacion en vivo via `order:updated` como el resto.

## 4. Reglas
CLAUDE.md del proyecto (aislamiento f19, sin estilos inline salvo custom properties, sin rem, hover solo `(hover: hover)`, sin throw,
sin em dash, i18n es y en, iOS). Logica pura con tests (`lib/orderDetails.ts` lectura defensiva de `extra_details`, atajos de tiempo
estimado, estado "retrasada"). Verificacion: `pnpm typecheck`, `pnpm test`, `pnpm build`, `node scripts/audit-css.mjs`. Sin navegador
ni servidores. Agregar "Decisiones" y reportar lo que queda sin ver.

## Decisiones
- **Archivos**: logica pura en `lib/orderExecution.ts` (no en `orderDetails.ts`, que ya es largo; lectura defensiva de
  `estimated_at`, `payment_state` y `extra_details`, atajos, "retrasada", tiempo restante, validacion del borrador, parametro
  `payment_state`). Moleculas `OrderEstimateMark`, `PaymentStateMark`, `EstimateInput`, `ExtraDetailsEditor`; organismo
  `OrderExecutionSections` (tres secciones del detalle); estilos en `styles/organisms/order-exec.css`; tokens `--color-pay-*` en
  `tokens.css` y su variante en `themes/light-clean.css`. Tests en `tests/orderExecution.test.mts`.
- **Entrega estimada**: visible para los tres roles en tarjeta (linea corta "Entrega: En 3 h") y detalle (fecha y tiempo restante).
  "Retrasada" es una pildora naranja (`--color-notify`), distinta de la "Vencida" roja de `due_at`; ambas pueden convivir. Se calcula
  con `useMinuteClock` (el detalle ahora usa tambien ese reloj para "vencida"). Edicion solo agent y admin: atajos (2 horas, 1 dia,
  3 dias, 1 semana) que guardan al tocar, fecha y hora local con "Guardar fecha" y "Quitar". Fecha fuera de rango (antes de hace 1
  dia o despues de 2 anos) se rechaza en el cliente con el mismo criterio que el servidor.
- **Orden**: `estimated` es un campo mas de `ORDER_SORT_FIELDS` (`sort=estimated`). Al elegirlo el sentido se rotula "Mas pronto" y
  "Mas tarde"; el sentido actual se conserva (no se cambia solo al elegir el campo). Los nulos al final los resuelve el servidor.
- **Estado de pago**: `PaymentStateMark` con paleta propia (verde, turquesa, gris, naranja, indigo, bronce). Solo se pinta si
  `showPayment` (agent y admin) y el detalle no renderiza la seccion para client. Edicion solo admin con `ChoiceGroup` (Sin estado,
  Anulado, Retenido). Si el estado ya es uno que mueve dinero se muestra solo lectura con una nota. Punto de enlace para f27:
  `<div data-slot="payment-flow" />` dentro de `OrderPaymentStateSection`. Filtro "Pago" (FilterRow con pildoras, incluye "Sin estado"
  = `none`) solo staff, cuenta como un grupo en el badge de filtros y limpia con "Limpiar filtros".
- **Detalles adicionales**: seccion propia "Detalles adicionales" (los tres roles, boton "Editar" siempre). Los datos bloqueados de
  la orden de pago (`details`) siguen en su bloque, ahora rotulado "Datos de la orden". Editor de filas con contadores 60 y 500,
  maximo 20, quitar fila, error por fila, guardado por PATCH con la lista completa y error generico. Etiqueta y valor se recortan
  antes de enviar (como el servidor). Si no hay cambios, Guardar solo cierra. En vivo: el detalle sigue el `order:updated` (el
  borrador abierto no se pisa).
- **Crear orden**: `OrderCreateForm` recibe `staff` (la lista lo pasa): el staff ve la seccion plegable "Entrega estimada"; todos
  la plegable "Detalles adicionales". Ahora el envio no deja escapar errores: muestra el texto generico (antes el fallo de red
  quedaba sin atrapar). El modal limita su alto a 90dvh con scroll.
- **Backend (b25) alineado** con `app/api/v1/orders.py` y `core/order_fields.py`: `estimated_at` ISO (null limpia), `extra_details`
  lista `{label, value}` (lista vacia borra), `payment_state` por PATCH solo admin (voided y held), `payment_state` del listado como
  csv canonico o `none`, `sort=estimated`. Errores: `VALIDATION_ERROR` y `FORBIDDEN` ya tienen texto en `errors`.
- **Sin ver visualmente**: ninguna pantalla se abrio en navegador. A revisar: la linea de entrega en la tarjeta (alto y recorte
  a 320 px), colores del estado de pago en tema claro y oscuro, la fila de fecha con sus dos botones en movil, el control
  `datetime-local` en iOS Safari (tamano y 16 px), el editor de filas con teclado abierto y el modal de crear orden con scroll.
