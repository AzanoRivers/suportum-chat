# Sesion Activa

> Sesion 2026-12-06: f35 sistema de temas (Crew Dragon + barrido de tokens) y f36 ajustes de apariencia.

## Plan
- f35 (frontend): registro de temas `lib/themes.ts`, `dark-dragon` pasa a `crew-dragon` (alias heredado), archivos de tema
  por tema, barrido de colores fijos a tokens, prueba de equivalencia: Crew Dragon NO cambia visualmente.
- f36 (frontend): textos de la pantalla Apariencia, orden cliente primero y separador "Admin", mejoras esteticas
  (ThemeCard en ambas pantallas, selector visual de posicion, contador y vista previa de etiqueta).
- Backend: sin cambios (verificar que no hay lista blanca de temas).
- Secuencial: f35 primero (toca CSS, i18n, ThemeCard), luego f36. Sin reviewers por iniciativa propia. Sin servidores ni navegador.
