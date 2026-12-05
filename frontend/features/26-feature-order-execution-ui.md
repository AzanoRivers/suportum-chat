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
