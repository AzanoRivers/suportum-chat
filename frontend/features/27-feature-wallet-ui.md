# 27 - Wallet y flujo de pago de ordenes - Frontend

> **Feature ID:** f27
> **Contraparte:** `backend/features/26-feature-wallet.md` (b26)
> **Origen:** pedido del usuario (2026-12-04), puntos 3.5 y 3.6.

## 1. App Wallet en el home
Nueva app "Wallet" para admin, agent y client (registrar en `lib/launcherApps.ts` con sus tests de `appsForRole`; etiqueta corta).

## 2. Vista (todos los roles)
- **Tarjeta de saldo** unificado por moneda: saldo, total de activos (entradas) y total de pasivos (salidas), con la linea grafica
  de Ordenes (tarjetas, jerarquia, tokens). Varias monedas = varias tarjetas pequenas.
- **Movimientos como tarjetas** (NO tabla): cada tarjeta es un movimiento, con distintivo claro de Activo (entra, verde del sistema)
  o Pasivo (sale, rojo del sistema), monto con signo, concepto, fecha, y enlace a la orden si existe (abre su detalle).
  Movimientos de reversa se rotulan como tales.
- **Filtros** con los componentes compartidos de f21 (`FilterBar`, `FilterPanel`, `FilterRow`): tipo (Todos, Activos, Pasivos), rango de
  fechas, moneda, busqueda por concepto, orden (fecha, monto) y direccion. Paginacion con total del servidor (como Ordenes, f23).
  Totales del filtro actual visibles.
- Actualizacion en vivo con `wallet:updated` (refresco del saldo y de la primera pagina, con pulso en las tarjetas nuevas).
- **Cliente:** boton "Recargar saldo" visible pero deshabilitado: al tocarlo muestra un aviso con efecto glitch (reutilizar
  `useGlitch`, `GlitchText`/`FeedbackBanner` y el patron de los tooltips glitch existentes) que dice "Funcion deshabilitada". No llama
  a ningun endpoint. Texto por i18n.
- **Agent:** solo lectura de lo propio.

## 3. Admin: cuentas y envio de dinero
- Selector de cuenta (lista con saldo, busqueda y filtro por rol) para ver el wallet de cualquier cuenta del proyecto con la misma vista.
- Boton/formulario "Enviar dinero": cuenta destino, tipo (Activo suma, Pasivo resta), monto (entrada numerica estilizada, decimales
  segun moneda, convertido a unidades menores sin floats: logica pura con tests), moneda, concepto obligatorio. `ConfirmDialog` con
  resumen antes de enviar. `Idempotency-Key` generada por envio para evitar dobles. Error generico por i18n.

## 4. Flujo de pago de la orden (admin) en `OrderDetail`
- El admin puede elegir el estado "Completada y pagada" (`settled`) y los estados de pago `Pagado`, `Pagado parcial`, `Pago menor`,
  `Pago mayor` (los que mueven dinero): al elegirlos se habilita un panel con un input estilizado del valor (prefijo con el monto de
  la orden, moneda, nota opcional) y un boton "Registrar pago" con resumen de quien recibe (agente) y de quien sale (cliente, o
  "sin cuenta" si es invitado) antes de confirmar. Llama a `POST /orders/{id}/payment`. Si no hay agente asignado, deshabilitar y explicar.
  `Anulado` y `Retenido` solo piden confirmacion. Mostrar la lista de pagos de la orden y el total pagado frente al monto.
- `settled` aparece como nuevo estado: pildora en filtros, color de acento propio y linea de progreso (`OrderProgress`), contadores,
  textos i18n. El agent y el client ven el estado "Completada y pagada"; el estado de pago interno sigue oculto al client (f26).
- Cuando un pago se registra, `order:updated` y `wallet:updated` actualizan las vistas.

## 5. Reglas
CLAUDE.md del proyecto (aislamiento f19, sin estilos inline salvo custom properties, sin rem, hover solo `(hover: hover)`, sin throw,
sin em dash, i18n es y en, iOS). Dinero con enteros, nunca floats; logica pura con tests (`lib/money.ts`, `lib/walletQuery.ts`,
estado del panel de pago). Verificacion: `pnpm typecheck`, `pnpm test`, `pnpm build`, `node scripts/audit-css.mjs`. Sin navegador ni
servidores. "Decisiones" al final y reportar lo que queda sin ver.
