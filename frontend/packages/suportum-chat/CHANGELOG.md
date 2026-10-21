# Changelog

## [Unreleased]

- Soporte: la app de chat directo pasa a ser **Soporte** para todos los roles. Historial de chats
  como tarjetas con asunto, fecha y estado, hasta 3 chats activos por usuario, el chat se crea al
  enviar el primer mensaje. Estados: pendiente, abierto, procesando, prioritario, error, reembolso,
  resuelto y cerrado. Un chat resuelto, cerrado o reembolsado se puede leer pero ya no admite mensajes
  y libera su cupo de chats activos.
- Soporte: al cambiar el estado de un chat aparece en la conversacion una marca sutil `Chat <estado>`
  (sin mostrar quien lo cambio), tambien en el historial.
- Soporte: punto naranja titilante de mensajes sin leer en el icono de Soporte y en la tarjeta del chat
  donde llegaron. Se quita al abrir Soporte o el chat correspondiente.
- Soporte: las tarjetas muestran `Ultimo mensaje: dd-mm-yyyy hh:mm` (fecha del ultimo mensaje) y la lista se ordena
  del mensaje mas reciente al mas antiguo.
- Chat: imagen con texto en el mismo mensaje, visor de imagen con animacion (copiar enlace y
  descargar), historial paginado hacia atras y apertura siempre desde el final.
- Aviso con el widget minimizado: suena `chatalert.wav` cuando llega un mensaje directo o de Soporte
  y la barra muestra `(Nuevo •)` en naranja con el punto parpadeando.
- Chat: el cursor queda en el campo de texto al abrir el chat general o uno de Soporte (en escritorio).
- Chat: el cuadro de comandos tiene un buscador por coincidencias (comando y texto de ayuda).
- Comando `/changestatus <estado>` (admin, dentro de un chat de Soporte): cambia el estado del chat, con
  los estados validos como ayuda al escribir.
- Comandos `/test` y `/testadmin` para admins, con sugerencias al escribir `/`. Variantes diferidas
  `/testnotify <seg> <texto>` y `/testnotifyadmin <seg> <texto>` para probar el aviso con el widget minimizado.
- Pantalla "Verificando sesion" con el branding del proyecto (o `SuportumChat`) y reintentos
  automaticos si el backend tarda en responder.
- Conexion: si una app no logra cargar, muestra "Reintentando conexion..." y, pasados 15 segundos,
  el error de conexion con boton para reintentar. El chat avisa cuando pierde la conexion y
  reconecta sin limite de intentos.
- Eliminada la prioridad de tickets (ahora es un estado) y la lista de chats directos.
- Dependencias actualizadas a sus ultimas versiones.

## [0.3.0] - 2026-09-27

> Nota: el changelog no tenia entradas entre 0.1.0 y 0.1.7 (varios publishes
> sin registro, package.json se bumpea en cada publish a npm y no siempre hay
> un cambio grande detras de cada patch). Se retoma el registro desde aca.
> La 0.2.0 se salteo por un doble bump accidental antes de este publish, no
> existe como version publicada.

- Project branding: logo del proyecto opcional en el Setup Wizard (paso 1) y
  editable despues en AdminSettings. PNG/JPG/GIF/WebP, maximo 2MB, redimensionado
  automatico a 512px, convertido a WebP.
- Validacion de API Key + dominio: el widget consulta el backend antes de decidir
  que pantalla mostrar. Si la API Key no existe en el servidor, muestra una
  pantalla informativa en vez de asumir que hay que crear un proyecto nuevo. Si la
  API Key es de otro dominio al que fue registrada, bloquea con una pantalla de
  error, nunca intenta el login.
- `locale` ahora acepta `'auto'` (o se puede omitir el prop): detecta el idioma
  del navegador del visitante (ingles/espanol), y recuerda en `localStorage`
  cualquier cambio manual de idioma hecho desde el toggle del propio widget.

## [0.1.0] - 2026-06-09

Initial release.

- Chat en tiempo real via Socket.IO (namespaces por proyecto)
- Tickets: creacion, asignacion, estados, prioridad
- Ordenes: kanban 5 columnas con expand/collapse fullscreen
- Gestion de usuarios con roles (admin)
- Temas: dark-dragon y light-clean con preview en vivo
- Role-based UI: client / agent / admin desde el mismo componente
- i18n: ingles y espanol
- iOS Safari: anti-zoom en inputs, 100dvh fallback, scroll inercial
- Widget animado con soporte de swipe-down en mobile
