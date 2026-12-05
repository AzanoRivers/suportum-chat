# f31: Wallet del admin: Recargar, Enviar y Retirar (frontend)

Contrato backend: `backend/features/30-feature-wallet-operations.md`.

## Boton y formulario del admin
- El boton "Ajustar saldo" pasa a **"Gestionar saldo"** (en: "Manage balance"). Abre un formulario con tres modos
  (control segmentado accesible): **Recargar**, **Enviar**, **Retirar**.
- Recargar: sin cuenta destino (es la propia). Monto, moneda y concepto. Texto de ayuda: "Suma saldo a tu cuenta. Queda
  registrado como recarga propia."
- Enviar: cuenta destino (el selector existente, excluyendo al propio admin), monto, moneda, concepto. Muestra el saldo
  disponible del admin en la moneda elegida y bloquea el envio si el monto lo supera (mensaje claro), ademas del error 409
  del backend como respaldo.
- Retirar: cuenta destino (excluyendo al admin), muestra el saldo de esa cuenta en la moneda elegida y valida igual.
- Confirmacion previa con resumen: operacion, monto, cuenta y concepto. Reutiliza `walletTransfer.ts` ampliado (funciones
  puras y armado del body nuevo con `operation`; ya no se envia `kind`).
- Errores 409 `INSUFFICIENT_BALANCE` e `IDEMPOTENCY_CONFLICT`, 404 y 429 con mensajes claros en es y en.

## Historial
- Las tarjetas de movimiento muestran la operacion y la contraparte: "Recarga propia", "Enviado a {nombre}", "Recibido de
  {nombre}", "Retiro por admin" / "Retirado de {nombre}" segun corresponda a la cuenta que ve la tarjeta; los movimientos
  sin `operation` (viejos y de ordenes) siguen igual que hoy. Filtro por operacion en `WalletFilters` solo si cabe sin
  recargar la barra de filtros compacta.
- Actualizacion en vivo con `wallet:updated` como ya existe, tambien para la cuenta receptora.
- Reglas de aislamiento f19, iOS, atomico, i18n es y en (actualizar las claves `wallet.send.*`, sin em dash), tokens
  existentes, cero estilos inline.

## Pruebas
Logica pura: armado del body por operacion, validacion de saldo por moneda, exclusion del propio admin, etiquetas de
tarjeta por operacion y rol que mira. `pnpm typecheck`, `pnpm test`, `pnpm build`, `node scripts/audit-css.mjs`.
