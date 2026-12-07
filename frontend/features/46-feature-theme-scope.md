# f46: Tema global del proyecto y tema personal de cuenta (con interruptor Global / Personal para el admin)

Contrato backend: `backend/features/37-feature-theme-default-and-preference.md` (otro agente lo implementa en paralelo; no toques backend).
Lee tambien `35-feature-theme-system.md`, `36-feature-appearance-settings-ui.md` y `38-feature-button-position-applied.md` (misma
arquitectura de marca publica: `lib/brandingStore.ts`, `useProjectBrandingPublic`, `useProjectSettings`).

## Hallazgo (verificado en codigo, a corregir)
1. El tema que el admin guarda en Ajustes no llega a clientes ni agentes: `useProjectSettings` solo corre para el admin (`GET /projects/me`) y la
   marca publica no traia el tema. Ademas, `useProjectSettings` hace `setTheme(projectTheme)` al cargar y al guardar, y `setTheme` escribe
   `suportum:theme`: el tema GLOBAL pisa la eleccion PERSONAL del propio admin en su dispositivo. Eso se separa.
2. La eleccion personal (`PersonalAppearanceScreen`, `ThemeProvider`) vive solo en `suportum:theme` del dispositivo, no en la cuenta.

## Comportamiento (reglas de producto)
- Capas del tema que se aplica, de mayor a menor: 1) tema PERSONAL de la cuenta; 2) tema del PROYECTO (global, de `GET /setup/branding`,
  campo `theme`); 3) prop `theme` del sitio; 4) `crew-dragon`. Funcion pura `resolveTheme({ personal, project, prop })` con pruebas (valores
  invalidos o vacios cuentan como "no hay", el id obsoleto `dark-dragon` vale como `crew-dragon`, nunca lanza). Cambia la precedencia
  actual (hoy la prop manda sobre el storage): documentalo en README es y en y en CHANGELOG (el valor del proyecto y el personal mandan sobre la
  prop, igual que pasa con la etiqueta, la posicion y el titulo).
- Tema PERSONAL: cualquier usuario autenticado lo elige y se guarda en su cuenta (`PATCH /auth/me/preferences {theme}`); se lee de
  `GET /auth/me` (`preferences.theme`) al iniciar o restaurar la sesion, y se sincroniza entre dispositivos. `suportum:theme` pasa a ser solo
  una CACHE LOCAL de la eleccion personal para pintar sin esperar red, tambien antes de iniciar sesion (pantalla de login): se escribe
  solo cuando el usuario cambia su tema o al cargar su preferencia de la cuenta, se borra si la cuenta no tiene preferencia (la cuenta manda) y
  respeta `persist={false}`. Quitar la eleccion personal (boton "Usar el del proyecto") la borra de la cuenta y de la cache.
  Cerrar sesion no borra la cache (el login se ve con el ultimo tema personal del dispositivo, como hoy).
- Tema del PROYECTO (global): solo el admin lo cambia. Se guarda con `PATCH /projects/me` en `settings.theme` y actualiza la cache de marca
  (`setCachedTheme`, patron de `setCachedHomeTitle`/`setCachedLogoUrl`) para que el efecto sea inmediato para quien no tenga preferencia
  personal. Guardar el global NO toca la preferencia personal de nadie, ni la del propio admin.
- Sin parpadeo: cuando no hay cache personal, la marca (que el boton ya espera, `BRANDING_WAIT_MS`) resuelve antes de pintar el boton y la
  ventana; verifica que el boton y la ventana no aparezcan con `crew-dragon` y salten al tema del proyecto, y si hace falta reutiliza esa
  misma espera. Un fallo de red cae a prop o defecto y nunca rompe nada.
- `useProjectSettings` deja de llamar a `setTheme` (ni lo escribe en el storage): solo actualiza la cache de marca con el tema del proyecto.
- Etiqueta "por defecto" (la insignia de verificado de `ThemeCard`, f43): marca el tema por defecto EFECTIVO para ese usuario (el del proyecto si lo
  hay, si no `crew-dragon`), no solo `DEFAULT_THEME`. El texto accesible sigue siendo "Tema por defecto del chat".

## Pantallas
- Cliente y agente (`PersonalAppearanceScreen`): el selector de tema guarda en la cuenta al instante, sin boton Guardar (como el resto de preferencias
  personales), con aplicacion optimista y reversion con aviso si el servidor falla (mensaje i18n por codigo, sin lanzar). Boton "Usar el
  del proyecto" (en: "Use the project default"), apagado o deshabilitado si no hay eleccion personal. Texto de ayuda: tu tema se guarda en tu cuenta y se ve igual en todos tus
  dispositivos.
- Admin (`ProjectAppearanceScreen`, campo de tema de `AppearanceForm`): encima del selector, un interruptor segmentado de dos opciones
  **Personal | Global** (en: Personal | Global), accesible (radiogrupo), con el valor inicial **Personal**. La opcion Global lleva el icono de
  advertencia (Lucide `TriangleAlert`) y, mientras esta seleccionada, se ve un aviso en linea con el mismo icono explicando el alcance.
  - Personal: el selector muestra y cambia el tema personal del admin (misma logica que cliente y agente: al instante, a su cuenta, con "Usar el
    del proyecto").
  - Global: el selector muestra y cambia el tema del proyecto como borrador del formulario (como hoy). Al pulsar Guardar del formulario, si el
    tema global cambio, se abre un MODAL DE ADVERTENCIA (usa el dialogo existente, con foco atrapado, Escape y fondo que cancelan, retorno de foco
    al boton) con titulo, texto claro del alcance ("Este sera el tema por defecto del chat para TODOS los clientes y agentes que no hayan elegido
    uno propio. Quienes ya eligieron el suyo lo conservan.") y dos botones: Cancelar (por defecto) y Aplicar a Todos (en: Apply to Everyone).
    Cancelar vuelve al formulario sin guardar nada (el resto de ajustes del formulario tampoco se envian hasta confirmar). Solo al confirmar se
    envia `settings.theme` junto con el resto. Si el tema global no cambio, no hay modal ni se envia distinto.
  - El tema global guardado se refleja de inmediato para el admin SOLO si el no tiene preferencia personal; la ayuda de la pantalla lo dice.
  - Mostrar cual es el tema global actual y si el admin tiene un personal que lo tapa (texto de ayuda breve, sin ensuciar).
- Textos es y en completos y simetricos, sin em dash, Title Case en espanol en etiquetas de campo. Reutiliza `SegmentedControl`, el dialogo y los
  avisos existentes; si falta una pieza, creala atomica.

## Reglas
Aislamiento f19 (sin `rem`, sin `@property`, prefijo `suportum-`, almacenamiento solo `suportum:*` via `safeStorage`, listeners limpios), iOS
(tap targets 44 px, inputs 16 px, sin hover fuera de `@media (hover: hover)`), cero estilo inline salvo custom properties, atomico, tokens de tema
(guardian de literales sin ampliar, equivalencia de f35 con `--allow-additions` contra la linea base
`C:\Users\andro\AppData\Local\Temp\claude\92d0f3b97db98cb8\e6744437-62b8-4d38-8e4a-e5407c7b104f\scratchpad\baseline.css`), nunca `throw`, sin em dash.
R5: el tema por defecto y las preferencias viven en el backend; el front solo las pide y las muestra (los ids de tema son constantes de presentacion).
El sonido de Stranger Things (f43) sigue sonando solo cuando el usuario elige ese tema en un selector, en las 2 pantallas, NO al cargar la
preferencia de la cuenta ni el tema del proyecto. Sin navegador, sin servidores, sin commit. No correr `isolation-run.mjs`.

## Pruebas
`resolveTheme` (todas las combinaciones de capas, basura, obsoleto), `brandingStore` con y sin `theme` (backend viejo) y `setCachedTheme`, cache
local (se escribe solo al elegir o al cargar la cuenta, se borra sin preferencia, respeta `persist`), `useProjectSettings` ya no escribe el
storage de tema, ThemeProvider con las capas, interruptor Personal/Global (valor inicial Personal, icono y aviso en Global, el modal solo aparece al
guardar un global distinto, Cancelar no guarda nada, Confirmar envia `settings.theme`), pantalla personal (guarda en cuenta, revierte si falla,
"Usar el del proyecto"), la insignia de por defecto sigue al tema efectivo, el sonido no suena al hidratar (f43), claves es/en simetricas y sin
em dash. typecheck, `pnpm test`, `pnpm build`, `node scripts/audit-css.mjs`, equivalencia de f35.

## Reporte final
Archivos tocados, resultado de cada comando, decisiones (en especial donde pusiste el modal, como evitaste el parpadeo y que paso con elecciones
locales previas). Si el reporte se trunca, escribe primero los resultados de comandos.
