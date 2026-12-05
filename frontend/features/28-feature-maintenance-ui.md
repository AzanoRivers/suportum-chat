# f28: Danger zone y ventana de mantenimiento (frontend)

Contrato backend: `backend/features/27-feature-maintenance-mode.md`.

## Admin: microapp "Danger zone" en Ajustes
- Nueva microapp solo admin en SettingsHub, nombre "Danger zone" (es y en), icono Lucide `TriangleAlert`, estetica de peligro
  (acento rojo del sistema de tokens, sin colores hardcodeados).
- Switch "Modo mantenimiento" con campo de mensaje opcional (max 200, contador). Activar exige confirmacion escribiendo el
  nombre del proyecto y explica: "client y agent seran expulsados y deberan iniciar sesion de nuevo. Los admin siguen
  entrando." Desactivar pide un confirmar simple.
- Estado cargado de `GET /projects/maintenance-status`, guarda con `PUT /projects/maintenance`. Errores con
  `FeedbackBanner`, sin romper el flujo.
- Mientras esta activo, el admin ve una franja discreta en el widget "Mantenimiento activo".

## Client y agent: ventana de mantenimiento (modal sobre el login)
La ventana NO reemplaza al login: se superpone. El login siempre esta disponible detras.

Es una ventana modal con la tarjeta holograma cyberpunk (borde neon, scanlines, barrido de luz, leve parpadeo, flotacion
suave), el texto "En mantenimiento", el mensaje opcional del admin y un boton "Ok". `role="dialog"` con `aria-modal`, foco
atrapado en Ok, Escape u Ok la cierran, y el contenido de debajo queda inerte mientras esta abierta. Entra con el glitch del
proyecto. Los admin nunca la ven.

Se abre sola por estado (maquina pura `maintenanceReduce` en `lib/maintenance.ts`):
1. **Estado inicial:** al abrir el widget, `/projects/verify` dice `maintenance: true`. La ventana aparece sobre el login. Si no
   se conoce el texto del admin, una sola consulta a `GET /projects/maintenance-status` lo trae (sin polling).
2. **Login rechazado:** un login valido de un no admin responde `503 MAINTENANCE`. El intento no inicia sesion y la ventana
   vuelve a abrirse con su Ok. Lo mismo para el registro.
3. **Expulsion:** a client y agent con sesion les llega `maintenance:started`, un `503 MAINTENANCE` en cualquier llamada o el
   handshake del socket es rechazado. La sesion local se limpia (igual que el vencimiento de sesion, via el efecto de
   `FloatingWidget` que cierra el socket y llama a `clearListOwner`), el widget vuelve al login y la ventana aparece sola encima.

Ok cierra la ventana y queda el login normal, donde los admin pueden entrar. No hay revision periodica: si el mantenimiento
termina, un login de client o agent simplemente funciona. `maintenance:ended` limpia el estado conocido.

Reglas visuales: `prefers-reduced-motion` (sin parpadeo, barrido ni flotacion), mobile first, iOS Safari (webkit, `dvh`, boton de
44px y texto de 16px) y aislamiento del widget f19 (CSS por la cadena del paquete, keyframes con prefijo `suportum-`, hover solo
en `@media (hover: hover)`, cero `rem`, cero estilos inline salvo custom properties). i18n es y en. Atomico: atomo `HoloFrame`,
moleculas `MaintenanceCard` y `MaintenanceStrip`, organismo `MaintenanceDialog`.

## Pruebas
`tests/maintenance.test.mts`: lectura del estado, deteccion del 503 y del rechazo del socket, confirmacion por nombre del
proyecto, maquina de la ventana (se abre por estado inicial, por 503 de login y por expulsion; Ok la cierra; el mensaje se
conserva; el fin del mantenimiento limpia), cierre de sesion local solo para client y agent, i18n. Ademas
`node scripts/audit-css.mjs`, `pnpm test`, typecheck y build.
