# Sesion Activa

> Sesion 2026-12-05: cierre de b21 a b23 / f22 a f24 y arranque de b24 a b26 / f25 a f27.

## Estado
- Commit unico de b21 a b23 y f22 a f24 (sin push) tras reviewers y pasada light.
- Specs listas: b24/f25 Notas, b25/f26 ejecucion de la orden, b26/f27 Wallet.

## Plan
- Orden: Notas, Ejecucion de la orden, Wallet (el wallet usa los campos de la ejecucion).
- Implementer backend y frontend en paralelo por feature. Sin reviewers hasta que el usuario lo indique.
- Prohibido tocar `backend/.env`, `backend/data/suportum.db`, `backend/uploads` y los servidores del usuario.
- Pendiente de decision: validacion de dominio en login, registro y sockets (opcion B).
