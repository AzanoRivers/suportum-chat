# f29: Moneda del chat, multi moneda y calendarios del Wallet (frontend)

Contrato backend: `backend/features/28-feature-multi-currency.md`.

## Ajustes admin
- Nueva seccion de moneda en una microapp admin existente (Brand o la que mejor encaje; si no encaja, microapp "Moneda"):
  selector de la moneda por defecto con simbolo y codigo, lista de `GET /projects/currency`. Guarda con
  `PUT /projects/currency`. Aviso: "No convierte saldos ni ordenes ya existentes."

## Multi moneda en pantalla
- `lib/money.ts` formatea por moneda (simbolo, decimales, CLP y COP sin decimales) para toda la lista soportada. Una unica
  fuente de verdad alineada con el backend.
- Wallet: una tarjeta de saldo por moneda con saldo, en el orden que da el backend; la por defecto primero. Los movimientos
  muestran su propia moneda. Totales por moneda, nunca sumados entre monedas. Filtro de moneda en `WalletFilters`.
- Formulario de enviar dinero del admin: selector de moneda y validacion contra el saldo de ESA moneda.
- Ordenes: precio y pagos se muestran en la moneda de la orden; el panel de pago usa la moneda de la orden (no editable
  si ya hay pagos vigentes).
- Errores `CURRENCY_NOT_SUPPORTED` con mensaje claro y las monedas aceptadas.

## Bug de calendarios en negro
Los selectores de fecha del filtro de Wallet salen negros. Corregir en CSS con `color-scheme` segun el tema del widget en
el elemento del input (dentro del shadow), fondo y texto desde tokens, e icono del calendario visible en tema claro y
oscuro (en webkit con `::-webkit-calendar-picker-indicator`). Comprobar el mismo problema en cualquier otro
`input[type=date]` del paquete y corregirlo igual. Reglas de aislamiento de f19.

## Pruebas
`money.test` por moneda (formato y decimales), conversion a minor units por moneda, saldos por moneda, totales sin mezclar,
`audit-css`, `pnpm test`, typecheck, build.
