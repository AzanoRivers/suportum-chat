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

## Decisiones
- **Archivos**: logica pura en `lib/money.ts` (dinero con enteros), `lib/walletQuery.ts` (consulta y lectura de respuestas),
  `lib/orderPaymentFlow.ts` (opciones del panel de pago, armado de la peticion, resumen, avance, `Idempotency-Key`),
  `lib/walletTransfer.ts` (formulario de envio) y `lib/orderLink.ts` (enlace de otra app a una orden). Stores en memoria
  `walletStore` y `walletViewStore` (limpiados en `sessionReset`; los movimientos nunca van a almacenamiento). Hooks `useWallet`
  (sincronizacion y `sendTransfer`), `useOrderPayments` (lista y `recordOrderPayment`) y `useOpenOrderFromState`. Moleculas
  `WalletBalanceCard` y `WalletEntryCard`; organismos `WalletView`, `WalletFilters`, `WalletAccounts`, `WalletSend` y
  `OrderPaymentPanel`; plantilla `WalletApp`; estilos `styles/organisms/wallet.css`. Tests: `money`, `walletFlow` (consulta,
  lecturas, pago, envio, enlace).
- **App**: id `wallet`, etiqueta "Wallet", registrada en `launcherApps.ts` para los tres roles justo despues de `notes`. La politica
  vive en el contrato generado por el backend (`directMachine.contract.json`, no se edita a mano): se pidio a key-back agregar
  `wallet` y regenerar. Hasta entonces fallan 3 tests de `directMachine.test.mts` (los que comparan contra el contrato).
- **Dinero**: todo monto que viaja es un entero en unidades menores. El texto del usuario se convierte sin floats (`parseMajorToMinor`:
  coma o punto, miles, decimales segun la moneda leidos de `Intl`, tope 10^12). Mas decimales de los que admite la moneda se
  rechazan (no se redondea lo que se escribe); solo el importe de la orden (un numero de `details.amount`) se redondea al entero mas
  cercano para prefijar el campo. Un separador unico con 3 cifras ("1,234") se toma como decimal y falla en USD en vez de adivinar.
  Para mostrar se usa `Intl.NumberFormat`. Un bug real cazado por los tests: el valor `all` del filtro de moneda tiene 3 letras y
  parecia un codigo valido (`ALL`, lek albanes); `currencyFilter` lo trata como "todas".
- **Vista**: tarjetas de saldo por moneda en fila desplazable (saldo grande, activos en verde y pasivos en rojo); movimientos como
  tarjetas con distintivo Activo o Pasivo, monto con signo, concepto como texto, fecha, etiqueta Reversa o Revertido y enlace a la
  orden. Filtros con `FilterBar`, `FilterPanel` y `FilterRow` (tipo, moneda, fechas, busqueda, orden), paginacion con el total del
  servidor, totales del filtro (`totals` por moneda) y pulso en las tarjetas nuevas. `wallet:updated` actualiza el saldo propio al
  instante y vuelve a pedir la pagina; tras reconectar se vuelve a pedir todo.
- **Cliente**: "Recargar saldo" es un boton con `aria-disabled` (se ve apagado pero recibe el toque): sacude con `useGlitch` y muestra
  un `FeedbackBanner` con efecto glitch "Funcion deshabilitada". No llama a ningun endpoint. Agent: solo lectura de lo propio.
- **Admin**: selector de cuenta (lista de tarjetas con saldo, busqueda y filtro por rol; `limit=100`), vista de cualquier cuenta con
  `?user_id=` (los filtros se limpian al cambiar de cuenta) y "Enviar dinero" (cuenta, tipo, monto con prefijo de moneda, moneda,
  concepto con contador, dialogo de confirmacion con resumen, `Idempotency-Key` por envio reutilizada en reintentos del mismo dialogo).
- **Pago de la orden** (reemplaza el hueco de f26): el selector PATCH de Anulado y Retenido ya no existe, porque anular reversa los
  movimientos y eso solo lo hace el endpoint de pago. El panel (solo admin, orden no cancelada ni pagada) ofrece "Completada y
  pagada", Pagado, Pagado parcial, Pago menor, Pago mayor, Anulado y Retenido. Monto prefijado con lo que falta (o el monto de la
  orden), moneda opcional, nota, resumen de quien recibe (agente) y quien paga (cliente o "Sin cuenta (invitado)"); sin agente las
  opciones que mueven dinero quedan bloqueadas con su explicacion. Anulado y Retenido solo confirman. "Completada y pagada" desde
  "Tomada" primero pasa la orden a Completada (PATCH) y luego registra un pago `paid`; desde "Completada" solo paga; desde otro estado
  se bloquea. Todo pasa por `ConfirmDialog`. La seccion muestra tambien lo pagado frente al monto (barra y faltante o exceso) y la
  lista de pagos (staff).
- **`settled`**: estado nuevo en filtros (pildora con conteo), acento propio (`--color-status-settled`, lima, con variante en tema
  claro), insignia, contadores e i18n ("Completada y pagada"; en la linea de progreso la etiqueta corta es "Pagada"). La linea de
  progreso ahora tiene 5 pasos: "Completada" ya no marca todo como hecho, solo `settled` lo hace. `isFinalOrderStatus` cuenta
  `settled` como final (ni vencida ni retrasada). El agent y el client ven el estado `settled`; el estado de pago interno sigue
  oculto al client.
- **Enlace a la orden**: desde un movimiento se abre la app de Ordenes con `onNavigateTo('orders', { orderId })`; las tres apps de
  Ordenes traen la orden por `GET /orders/{id}` y abren su detalle (`useOpenOrderFromState`).
- **Backend (b26) alineado** con `wallet.py`, `core/wallet.py` y `orders.py`: `GET /wallet/accounts` usa `user_id`, `GET
  /orders/{id}/payments` devuelve `total_paid` y `currency`, `POST /orders/{id}/payment` devuelve la orden ya actualizada (se usa tal
  cual, sin segunda peticion), nota hasta 500, codigos `NO_AGENT`, `ALREADY_SETTLED`, `ALREADY_VOIDED`, `ORDER_CANCELLED` e
  `IDEMPOTENCY_CONFLICT` con texto en `errors`. Se envia `Idempotency-Key` (se agrego un parametro opcional de cabeceras a
  `apiClient.post`).
- **Sin ver visualmente**: ninguna pantalla se abrio en navegador. A revisar: la fila de saldos desplazable a 320 px, las tarjetas de
  movimiento (alto y recorte del concepto), los colores activo y pasivo en tema claro, el aviso glitch del cliente, el campo de monto
  con prefijo de moneda en iOS Safari (16 px), el selector de cuenta embebido en "Enviar dinero", el panel de pago con siete
  opciones en dos columnas, la linea de progreso de 5 pasos y los dialogos de confirmacion. Tampoco se corrieron
  `node scripts/isolation-run.mjs` ni `pnpm smoke:consumer` (necesitan navegador o servidor).
- **Lote de correcciones del reviewer (f25, f26, f27)**: el panel de pago no se monta hasta conocer los pagos previos (muestra "Cargando") y
  re-prefija el monto con lo que falta mientras el usuario no lo haya tocado (`payPrefill`, con tests); el aviso de pago exitoso y el foco
  viven en `OrderPaymentStateSection` (sigue montada cuando la orden queda pagada y el panel desaparece). `WalletView` usa una copia de la
  cuenta mirada guardada en `walletViewStore.viewedAccount` (nombre, rol y saldos), puesta al dia con `freshViewedAccount` si una lista
  de cuentas la trae: nunca cae a "Mi wallet" ni a "sin saldo" por una busqueda del selector. `lib/template.ts` (`fillTemplate`) rellena
  marcadores en una pasada con funcion de reemplazo: el texto del usuario ("Bono $$50") se inserta tal cual en Notas, Wallet y pago.
  `NotesList` llama `claimListOwner` antes de pedir; `confirmedIds` y `pushEpoch` de `notesApi` caen con `useNoteStore.reset()`.
  `numberToMinor` entiende notacion exponencial. `.wallet-card__order` tiene area tactil de 36px (`::before`). Se retiraron
  `EDITABLE_PAYMENT_STATES`, `isEditablePaymentState` y cuatro claves i18n sin uso.
- **B5, moneda "ALL" no filtrable (decision documentada, sin cambio)**: el valor `all` del filtro de moneda significa "todas"; el lek
  albanes (`ALL`) no se puede filtrar por moneda. Se acepta por ser un caso sin uso real en el proyecto.
