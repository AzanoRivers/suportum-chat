# f44: Titulo personalizable de la pantalla de inicio (por idioma) en Ajustes

Contrato backend: `backend/features/36-feature-home-title.md` (otro agente lo implementa en paralelo; no toques backend).

## Que se muestra
La cabecera de la ventana (`templates/OsShell.tsx`) arma `mainTitle` = titulo de la app abierta, o `t('widget.support')` en el inicio, y luego
` - NombreDelProyecto`. Cambia SOLO el caso del inicio: si el proyecto tiene un titulo para el idioma activo, ese texto reemplaza a
`widget.support`; si no, queda el texto por defecto de siempre. Dentro de una app el titulo sigue siendo el de la app (no se cambia). El
nombre del proyecto no se toca. El idioma activo es el del widget (incluida la prop `language` forzada).

## Datos
- El titulo viaja en el endpoint publico de marca (`GET /setup/branding`, campo `home_title: {es: string|null, en: string|null} | null`) y se
  guarda desde Ajustes con `PATCH /projects/me` en `settings.home_title` (`{es: string|null, en: string|null}`; cadena vacia se envia como
  `null`; el backend reemplaza todo el mapa). Limite 30 caracteres (constante del front junto a `BUTTON_LABEL_LIMIT`, con la misma funcion
  de limpieza: recorta, descarta vacio, nunca lanza).
- `lib/brandingStore.ts` suma `homeTitle` (`Record<Locale, string | null> | null`), tolerante a campos ausentes (un backend viejo no lo manda),
  igual que `buttonLabel`. Funciones puras en `lib/homeTitle.ts` (parseo, `resolveHomeTitle(raw, locale, fallback)` y limite) con
  pruebas. Tras guardar, la marca en cache se actualiza (mismo patron que `setCachedButtonLabel` en `useProjectSettings`) para que la
  cabecera cambie sin recargar.
- `useProjectBrandingPublic` expone `homeTitle`. El titulo del inicio no debe parpadear: mientras la marca carga se muestra el defecto (igual que hoy)
  y al resolver se aplica el del proyecto.

## Pantalla de Ajustes (apariencia, solo admin)
En `ProjectScreens.tsx`, el formulario de apariencia donde hoy esta "Texto del boton" (`settings.buttonLabel`): agregar, justo debajo,
un campo "Titulo del inicio" / "Home Title" (Title Case en es en la etiqueta del campo) con DOS entradas compactas, una por idioma (etiqueta o
etiqueta corta ES / EN con el nombre del idioma accesible), de la misma altura y estilo que las demas entradas del formulario, lado a lado
cuando caben y apiladas en movil (mismo criterio que la matriz de nombres de rol, f39; reutiliza sus piezas visuales si encajan, por
ejemplo contador y tono de aviso de `counterTone`, sin duplicar).
- Placeholder de cada entrada: el texto por defecto de ese idioma (`translateIn(locale, 'widget.support')`), no el del idioma activo, para
  que se vea que vacio = por defecto.
- Contador "n/30" por entrada con el aviso de cerca del limite (como el de nombres de rol), `maxLength` 30, error por entrada con
  `aria-invalid` y mensaje i18n si el servidor responde `HOME_TITLE_INVALID` (422) o si el texto trae `<` o `>`.
- Aviso explicativo pequeno bajo las entradas (texto de ayuda con icono `Info` de Lucide, estilo del hint ya existente de los campos de
  Ajustes): "Solo cambia el titulo de la pantalla de inicio. Dentro de cada app, el titulo es el nombre de esa app y no se puede
  modificar. Si lo dejas vacio se usa el titulo por defecto de cada idioma." / en equivalente. Claves i18n nuevas es y en, simetricas.
- Se guarda junto con el resto de apariencia (mismo boton y mismo `updateSettings`, mismo manejo de "cambios sin guardar", de estado
  guardando y de mensaje de exito/error que ya usa el formulario); `home_title` va siempre en el payload con los dos idiomas.
- Una vista previa viva opcional NO es necesaria, pero el campo debe dejar claro el resultado: por ejemplo bajo cada entrada o en el hint
  mostrar el titulo tal como saldra ("Soporte - NombreDelProyecto") solo si es barato con las piezas existentes; si no, omitirlo.

## Reglas
Aislamiento f19 (sin `rem`, sin `@property`, prefijo `suportum-`, almacenamiento solo `suportum:*`), iOS (inputs 16 px, tap targets, sin hover
fuera de `@media (hover: hover)`), cero estilo inline salvo custom properties, atomico, tokens de tema (guardian de literales sin
ampliar, equivalencia de f35 con `--allow-additions` contra la linea base
`C:\Users\andro\AppData\Local\Temp\claude\92d0f3b97db98cb8\e6744437-62b8-4d38-8e4a-e5407c7b104f\scratchpad\baseline.css`), i18n es y en
completos sin em dash, nunca `throw`. R5: el titulo vive en la base de datos del proyecto (backend), el front solo lo muestra y lo edita; no
hay titulos de negocio escritos en el front salvo los textos por defecto de i18n. Sin navegador, sin servidores, sin commit. No correr
`isolation-run.mjs`.

## Pruebas
`lib/homeTitle` (parseo con basura, limite, `resolveHomeTitle` por idioma con y sin texto, nunca lanza), `brandingStore` con y sin
`home_title` (backend viejo), cabecera: en el inicio usa el titulo del idioma activo y sin texto cae a `widget.support`; dentro de una app
el titulo es el de la app (lectura de fuente o prueba del calculo del titulo), formulario (payload con los dos idiomas, vacio como `null`,
contador, error `HOME_TITLE_INVALID`, aviso presente), claves es/en simetricas y sin em dash. typecheck, `pnpm test`, `pnpm build`,
`node scripts/audit-css.mjs`, equivalencia de f35.

## Reporte final
Archivos tocados, resultado de cada comando, decisiones que tomaste. Si el reporte se trunca, escribe primero los resultados de comandos.
