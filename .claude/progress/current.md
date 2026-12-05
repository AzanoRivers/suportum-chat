# Sesion Activa

> Sesion 2026-12-05 (parte 3): b30 / f31 operaciones del admin en el Wallet.

## Plan
- Recargar (propia, sin validar), Enviar (exige saldo del admin, dos movimientos enlazados), Retirar (exige saldo de la cuenta).
- Migracion 020 con columnas `operation`, `transfer_id`, `counterparty_id`.
- Implementers: backend y frontend en paralelo. Sin reviewers por iniciativa propia. Sin servidores ni navegador.
