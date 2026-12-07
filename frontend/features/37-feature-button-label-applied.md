# f37: La etiqueta del boton de chat se aplica de verdad (y por defecto es "Chat - Suportum")

Contrato backend: `backend/features/32-feature-public-button-label.md` (`GET /setup/branding` devuelve `button_label`).

## Problema
El campo "Etiqueta del Boton de Chat" de Ajustes (Estilo) se guarda en `settings.button_label`, pero el widget no lo usa: el
texto del boton flotante sale de la prop `buttonLabel` del sitio (la demo pasa `"Chat - Suportum"`) o, sin prop, de
`widget.support` ("Soporte"). El usuario espera que ese campo modifique el texto del boton y que, sin personalizar, el boton diga
"Chat - Suportum".

## Comportamiento
- Texto del boton flotante (`ChatButton`, tanto el boton cerrado como el restaurado desde minimizado, `FloatingWidget.tsx`):
  1. etiqueta del proyecto (`button_label` de `/setup/branding`, no vacia) si existe;
  2. si no, la prop `buttonLabel` del sitio, si la pasa;
  3. si no, el defecto "Chat - Suportum".
  Documentar esta precedencia en README es y en (la etiqueta que el admin guarda en Ajustes manda sobre la prop).
- Defecto: clave nueva `widget.defaultButtonLabel` = "Chat - Suportum" en es y en (la marca no se traduce). No cambiar
  `widget.support` ("Soporte") salvo que solo se use para esto; comprobarlo con grep y, si tiene otros usos, no tocarlo.
- Ajustes: `ButtonLabelField` muestra el defecto "Chat - Suportum" como placeholder del campo y en el chip de vista previa
  cuando el campo esta vacio (hoy muestra `widget.support`). Ayuda: dejarlo vacio usa "Chat - Suportum". Vaciar el campo y guardar
  vuelve al defecto.
- Lectura en el widget: extender `useProjectBrandingPublic` (cache de modulo y fetch ya existentes) con `buttonLabel`. El
  `FloatingWidget` necesita el `apiUrl` para pedirlo; si no hay `apiUrl` o falla la peticion, usa prop o defecto. Nunca bloquear ni
  romper el boton por un fallo de red.
- Sin parpadeo: el boton no debe mostrar primero un texto y cambiarlo a otro un instante despues. El texto aparece cuando la marca
  resolvio, o tras un tiempo maximo corto (1500 ms) o al fallar, con el que corresponda segun la precedencia. El icono del boton
  puede verse de inmediato. Respetar el aislamiento f19: la peticion es solo al propio `apiUrl` del widget, sin cookies ni
  almacenamiento nuevo.
- Actualizacion en vivo: al guardar Ajustes (Estilo) con exito, actualizar la cache de marca (y el `buttonLabel` mostrado) para
  que el boton cambie sin recargar la pagina. Mismo mecanismo que se use para que el logo se refresque, si existe.
- Posicion: `settings.position` tiene la misma carencia (se guarda, nadie lo lee). NO la cambies en esta tarea; reportalo
  en tu informe tal cual (donde se guarda, quien la leeria y que habria que hacer) para decidir despues.

## Reglas
Aislamiento f19, iOS, cero em dash, cero estilo inline salvo custom properties, atomico, i18n es y en, tokens de tema (el test
guardian de literales de color debe seguir pasando). Sin navegador, sin servidores, sin commit.

## Pruebas
Funcion pura de precedencia (proyecto, prop, defecto; vacios y espacios), `useProjectBrandingPublic` con `button_label` (cache, fallo),
claves es/en, `ButtonLabelField` con defecto como placeholder y vista previa, actualizacion de la cache al guardar. typecheck, test,
build, `node scripts/audit-css.mjs`, equivalencia de f35 con `--allow-additions` si tocas CSS.
