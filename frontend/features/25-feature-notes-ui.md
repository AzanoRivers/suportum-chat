# 25 - App Notas - Frontend

> **Feature ID:** f25
> **Contraparte:** `backend/features/24-feature-notes.md` (b24)
> **Origen:** pedido del usuario (2026-12-04), punto 3.1.

## 1. App en el home
Nueva app "Notas" en el launcher para los tres roles (registrar en `lib/launcherApps.ts`, icono Lucide, mismas reglas que las demas apps
y sus tests de `appsForRole`). Etiqueta corta que quepa en el icono.

## 2. Vista
- **Microcards**, no tabla: cada nota es una tarjeta con titulo, descripcion corta (primeras lineas del cuerpo, truncado con
  elipsis, sin HTML), fecha de creacion (relativa o corta segun `relativeTime`) y un asa de arrastre visible.
- Cuadricula compacta responsive (misma densidad y lenguaje visual que las tarjetas de Ordenes de f20), estado vacio claro con boton
  "Nueva nota", boton "Nueva nota" fijo en la barra de la app.
- Tocar una tarjeta abre un editor (titulo y cuerpo, Guardar, Eliminar con `ConfirmDialog`). Crear usa el mismo editor.
  Contadores de caracteres cerca de los limites (100 y 5000). Maximo 200 notas: mensaje claro al llegar.
- **Reordenar arrastrando**, en escritorio Y en movil:
  - Implementacion propia con Pointer Events (sin dependencias nuevas): en tactil se activa con pulsacion larga (~250 ms) sobre la
    tarjeta o arrastrando el asa, sin bloquear el scroll normal (usar `touch-action` solo en el asa y `setPointerCapture`); en
    escritorio, arrastre inmediato desde el asa o la tarjeta con umbral de 5 px.
  - La tarjeta arrastrada se levanta (sombra, escala leve), las demas se desplazan con animacion (`transform`, sin `top/left`),
    autoscroll del contenedor al acercarse a los bordes, cancelacion con Escape o al soltar fuera.
  - Alternativa accesible por teclado y lector de pantalla: botones "Subir" y "Bajar" en el menu de la tarjeta o en el editor, con
    aviso `aria-live` de la nueva posicion.
  - Reorden optimista: se actualiza la lista al soltar y se envia `PUT /notes/order` con la lista completa de ids; si falla, se
    revierte con un aviso generico. Un solo envio en vuelo; si se reordena de nuevo mientras viaja, se encola el ultimo estado.
  - Respetar `prefers-reduced-motion` (sin animaciones de desplazamiento).
- Logica pura testeable en `lib/noteOrder.ts` (mover un indice, calcular el destino por posicion del puntero, encolar) con tests
  de `node --test`. Store `noteStore` (zustand) con `fetch`, `create`, `update`, `remove`, `reorder` que devuelven resultados
  controlados (nunca lanzan). Nada de notas en `safeStorage` ni en almacenamiento persistente (son privadas): solo memoria, y se
  limpian con `sessionReset`.

## 3. Reglas
CLAUDE.md del proyecto (aislamiento f19, cero estilos inline salvo custom properties como la posicion del arrastre, sin rem, fuentes
genericas, keyframes `suportum-`, hover solo en `(hover: hover)`, sin throw, sin em dash, i18n es y en, iOS: dvh, 16 px en inputs,
touch 36 px+, prefijos webkit). Verificacion: `pnpm typecheck`, `pnpm test`, `pnpm build`, `node scripts/audit-css.mjs`. Sin
navegador, sin servidores. Agregar "Decisiones" al final y reportar lo que queda sin ver visualmente (sobre todo el arrastre tactil).
