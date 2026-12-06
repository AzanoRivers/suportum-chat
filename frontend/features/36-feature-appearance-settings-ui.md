# f36: Ajustes de apariencia (textos, orden por rol y estetica)

Depende de f35 (registro de temas, `ThemeId`, `normalizeTheme`, vista previa con colores reales). Solo frontend.

## Pantallas
- Admin: `ProjectAppearanceScreen` (`AppearanceForm` en `ProjectScreens.tsx`). Guarda `theme`, `language`, `position`,
  `button_label` en el proyecto, como hoy.
- Cliente y agente: `PersonalAppearanceScreen` (`PersonalScreens.tsx`). Tema e idioma de este dispositivo, como hoy.

## Orden y separador "Admin"
- Primero las opciones que tambien ve el cliente (Tema, Idioma). Despues un separador pequeno con el texto "Admin" y debajo
  solo lo exclusivo del admin: Posicion del boton de chat y Texto/Etiqueta del boton de chat.
- Separador: componente atomico/molecula nuevo (`SettingsDivider`) con linea y texto corto centrado o a la izquierda, mismo
  lenguaje cyberpunk (linea fina con el color de acento tenue), accesible (`role="separator"` con `aria-label`). Sin estilos
  inline. Reutilizable para otras pantallas. Si en el futuro hay mas opciones solo-admin, caen bajo el mismo separador.

## Textos (es y en, Title Case en espanol como pidio el usuario)
- `settings.position`: "Posición del Botón de Chat" (en: "Chat Button Position").
- `settings.buttonLabel`: "Etiqueta del Botón de Chat" (en: "Chat Button Label").
- `settings.theme`: "Tema del Chat" (en: "Chat Theme"). Idioma: "Idioma del Chat" (en: "Chat Language") solo en la pantalla de
  admin; en la personal se queda "Idioma".
- Revisar el resto de etiquetas de la pantalla para que sean igual de intuitivas y consistentes (mismo criterio de Title Case en
  titulos de campo). Ayudas cortas bajo los campos cuando aclaren (por ejemplo que la posicion y la etiqueta las ve todo el
  mundo en tu sitio, y que tema e idioma de aqui son los del proyecto).
- Sin em dash. No tocar el nombre de la microapp ("Estilo") salvo que quede claramente mejor; si cambia, avisarlo.

## Estetica
- Tema: la admin y la personal usan la misma cuadricula de `ThemeCard` con vista previa en vivo (hoy la personal usa botones
  de radio). La tarjeta lee sus colores del registro (f35) y muestra el nombre del tema ("Crew Dragon", "Light Clean"). La
  tarjeta activa se destaca con el acento y una marca de check. Accesible (radiogroup o toggle con `aria-pressed`, flechas).
- Posicion del boton de chat: selector visual 2x2 (mini pantalla con un punto en la esquina elegida) en lugar de cuatro
  radios de texto, conservando semantica de radio, teclado y etiquetas accesibles (`Inferior derecha`...). El punto usa
  el color de acento.
- Etiqueta del boton: campo de texto con contador de caracteres (maximo 60) y un chip de vista previa del boton con el texto.
- Espaciado y jerarquia: cada campo con su etiqueta y ayuda; separacion consistente con las otras microapps (Moneda, Roles).
- Todo con tokens del tema (nada de colores fijos, ver f35), dos temas funcionando, movil y iOS, `prefers-reduced-motion`.

## Reglas
Aislamiento f19, iOS, cero em dash, cero estilo inline salvo custom properties, atomico, i18n es y en completos. No abrir
navegador ni arrancar servidores.

## Pruebas
Textos y claves es/en completos; orden (Tema e Idioma antes del separador "Admin", posicion y etiqueta despues; en la pantalla
personal no existe el separador ni los campos admin); selector de posicion (valor, teclado); contador de etiqueta; ThemeCard
con colores del registro. typecheck, test, build, audit-css.
