// Verificaciones FUNCIONALES con sesion iniciada (feature 19, spec seccion 11.5). Las corre `isolation-live.mjs` en las paginas `hostile` y
// `clean` (y los dos temas): eventos REALES por CDP dentro del shadow del widget, dos usuarios con Socket.IO real y un backend
// temporal propio. Cada verificacion deja un check con id estable (prefijo `live-`) en `window.__ISOLATION_RESULT__.checks` de la
// pagina del usuario A (`__live.addCheck` + `__live.finish`), y el runner lo lee de vuelta.
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { LivePage, login, goHome, openApp, LAUNCHER, VIEWPORT, liveUrl, startBackend, sleep, ROLE_APPS } from './isolation-live.mjs'
import { withClipboardLock } from './cdp-input.mjs'

const HOST_PROBE_URL = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'apps', 'demo', 'isolation', 'host-probe.js')).href

const GENERAL_LONG = { sel: '.msg-content', text: 'Lorem ipsum' }

/**
 * Crea un `add(id, ok, detail)` que acumula los checks y un `skip(id, detail)` para los NO MEDIBLES: salen con `ok: null` y estado
 * `NOT_MEASURABLE`, y no cuentan como PASS ni como FAIL (un check que no mide nada no puede inflar el conteo).
 */
function checkList() {
  const list = []
  return {
    list,
    add: (id, ok, detail) => { list.push({ id, ok: Boolean(ok), detail }) },
    skip: (id, detail) => { list.push({ id, ok: null, status: 'NOT_MEASURABLE', detail }) },
  }
}

async function pageValue(pg, key) { const p = await pg.live('page'); return p ? p[key] : null }

/** Ejecuta `fn` capturando cualquier excepcion inesperada del conductor: se convierte en un check fallido, nunca se relanza. */
async function guarded(add, id, fn) {
  const t0 = Date.now()
  try {
    await fn()
    if (globalThis.__ISO_VERBOSE) console.log(`    [${id}] ${Math.round((Date.now() - t0) / 100) / 10} s`)
  } catch (e) {
    add(id, false, `excepcion del conductor: ${(e && e.message) || e}`)
  }
}

/** Abre el menu de opciones de una tarjeta `.user-card` (hover real + clic) y devuelve true si aparecio el menu. */
async function openCardMenu(pg, nth, menuSel = '.user-menu') {
  await pg.hover({ sel: '.user-card', nth }, 300)
  await pg.click({ sel: '.user-card__menu-btn', nth }, { wait: 500 })
  return pg.live('exists', { sel: menuSel })
}

/** Clic real en la esquina interior de un elemento (su relleno): cae DENTRO del menu sin activar ningun elemento. */
async function clickInsideEdge(pg, spec) {
  await pg.locate(spec, false)
  const p = await pg.live('insidePoint', spec)
  if (!p) { pg.note(`sin punto interior para ${JSON.stringify(spec)}`); return false }
  return pg.clickAt(p.x, p.y, { wait: 400 })
}

const OUTSIDE = { sel: '.os-title' }

export async function runFunctionalJob(ctx, env, job) {
  const { add, skip, list } = checkList()
  const { hostProbeCheck } = await import(HOST_PROBE_URL)
  const out = { job, checks: list, notes: [], errors: [], serverLog: '', fatal: null, portFree: null }
  const name = `func-${job.page}${job.hostile ? '-' + job.hostile : ''}-${job.theme}`
  const backend = await startBackend(env, name, ctx.baseUrl)
  if (!backend.ok) { out.fatal = backend.error; return out }
  const A = new LivePage(ctx.cdp, `${name}-A`, VIEWPORT)
  const B = new LivePage(ctx.cdp, `${name}-B`, VIEWPORT)
  const T = new LivePage(ctx.cdp, `${name}-T`, VIEWPORT)
  const urlA = liveUrl(ctx.baseUrl, env, backend, { page: job.page, role: 'admin', theme: job.theme, hostile: job.hostile || 'all' })
  const urlB = liveUrl(ctx.baseUrl, env, backend, { page: job.page, role: 'client', theme: job.theme, hostile: job.hostile || 'all' })
  const urlT = liveUrl(ctx.baseUrl, env, backend, { page: job.page, role: 'admin', theme: job.theme, hostile: job.hostile || 'all' })
  const scroll = []
  try {
    for (const [pg, url, opts] of [[A, urlA, {}], [B, urlB, {}], [T, urlT, { touch: true }]]) {
      const o = await pg.open(url, opts)
      if (!o.ok) { out.fatal = `no se pudo abrir ${pg.name}: ${o.error}`; return out }
    }
    for (const pg of [A, B, T]) {
      if (!(await pg.waitExpr('Boolean(window.__live && window.__live.ready)', 40000))) { out.fatal = `la pagina live no cargo (${pg.name})`; return out }
    }
    const sample = async () => { scroll.push(await pageValue(A, 'scrollY')) }

    // ------------------------------------------------------------------ (M1) el host esta activo de verdad
    await guarded(add, 'live-host-probe-active', async () => {
      const probe = await A.val('window.__live.hostProbe()', null)
      const c = hostProbeCheck(job.page, job.hostile || 'all', probe)
      add('live-host-probe-active', c.ok, c.detail)
      await A.live('siteJsReset')
      await A.live('focusPageEl', 'host-focus')
    })

    // ------------------------------------------------------------------ (l) foco de la pagina y (m) scroll
    await guarded(add, 'live-page-focus', async () => {
      await A.waitFor(LAUNCHER, 20000, 'lanzador')
      const focused = await A.live('focusPageEl', 'host-focus')
      const base = await A.live('page')
      scroll.push(base.scrollY)
      let afterOpen = null
      let afterFieldClick = null
      const ok = await login(A, env.creds.admin, {
        onOpened: async () => { afterOpen = { ...(await A.live('page')), focusInField: await A.val(`(() => { const a = window.__live.sh().activeElement; return Boolean(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) })()`, true) }; await sample() },
        onFieldClicked: async () => { afterFieldClick = await A.live('active'); await sample() },
      })
      await sample()
      if (!ok) { add('live-login', false, `login real fallido: ${A.notes.slice(-3).join('; ')}`); return }
      add('live-login', true, 'login real (teclado y raton CDP) en el shadow: llega al escritorio')
      // Montar no roba el foco (la pagina sigue en #host-focus hasta el clic). El clic real sobre el lanzador mueve el foco de forma
      // NATIVA (un boton enfocable en cualquier pagina), pero el widget NO lo manda a sus campos por su cuenta al abrirse.
      const kept = focused && base && /host-focus/.test(base.active) && afterOpen && afterOpen.focusInField === false
      add('live-page-focus', kept, kept
        ? 'tras montar la pagina conserva el foco en #host-focus; al abrir con un clic real el widget no enfoca ningun campo por su cuenta (el foco nativo del clic en el lanzador no cuenta)'
        : `foco antes del clic: ${base ? base.active : '?'}; campo del widget enfocado solo al abrir: ${afterOpen ? afterOpen.focusInField : '?'}`)
      const moved = afterFieldClick && afterFieldClick.shadowEl && /login-email/.test(afterFieldClick.shadow)
      add('live-page-focus-moves-inside', moved, moved ? 'al hacer clic dentro del widget el foco pasa al campo del shadow (#login-email)' : `tras el clic en #login-email el foco esta en ${afterFieldClick ? afterFieldClick.shadow : '?'}`)
    })
    if (!list.find((c) => c.id === 'live-login' && c.ok)) { out.fatal = 'sin login no se puede seguir'; out.notes = A.notes; return out }

    // B (client): login real; queda en el escritorio.
    const okB = await login(B, env.creds.client)
    add('live-login-second-user', okB, okB ? 'segundo usuario (client) con login real en otra pagina' : `login de B fallido: ${B.notes.slice(-3).join('; ')}`)
    await sleep(1200)

    // Apps visibles por rol (comprobacion estricta del escritorio de A y B).
    await guarded(add, 'live-apps-by-role', async () => {
      const a = await A.live('texts', { within: '.os-launcher', sel: '.app-icon-btn .app-icon-label' })
      const b = await B.live('texts', { within: '.os-launcher', sel: '.app-icon-btn .app-icon-label' })
      const ea = [...ROLE_APPS.admin, 'Sign Out']
      const eb = [...ROLE_APPS.client, 'Sign Out']
      const ok = JSON.stringify(a) === JSON.stringify(ea) && JSON.stringify(b) === JSON.stringify(eb)
      add('live-apps-by-role', ok, ok ? `admin ve ${a.join(', ')}; client ve ${b.join(', ')}` : `admin: ${JSON.stringify(a)}; client: ${JSON.stringify(b)}`)
    })

    // ------------------------------------------------------------------ (e) envio y entrega en vivo
    const token = `live-${job.page}-${job.theme}-${Date.now() % 100000}`
    await guarded(add, 'live-send-message', async () => {
      // B se queda en el escritorio: el punto de "mensaje nuevo" aparece en el icono de General.
      await B.moveAway()
      if (!(await openApp(A, 'General'))) { add('live-send-message', false, 'no se pudo abrir General en A'); return }
      await A.waitFor({ sel: '.msg-list .msg-bubble' }, 12000, 'mensajes de General')
      await sleep(800)
      await sample()
      await A.click({ sel: '.msg-textarea' }, { wait: 300 })
      await A.typeText(`hello from admin ${token}`)
      const typed = await A.live('value', { sel: '.msg-textarea' })
      await A.key('Enter', { wait: 200 })
      const sentOk = await A.waitFor({ sel: '.msg-content', text: token }, 8000, null)
      add('live-send-message', typed === `hello from admin ${token}` && sentOk, sentOk
        ? 'teclear con insertText en el compositor del shadow y Enter real: el mensaje aparece en el chat del emisor (ida y vuelta por Socket.IO real)'
        : `el mensaje no aparecio en el chat del emisor (valor tecleado ${JSON.stringify(typed)})`)
      const emptied = (await A.live('value', { sel: '.msg-textarea' })) === ''
      add('live-composer-clears', emptied, emptied ? 'el compositor se vacia tras enviar' : 'el compositor conserva el texto tras enviar')
    })
    await guarded(add, 'live-realtime-delivery', async () => {
      const dot = await B.waitFor({ within: '.os-launcher', sel: '.app-icon-btn .app-icon-dot' }, 10000, null)
      add('live-unread-indicator', dot, dot ? 'B (en el escritorio) ve el punto de mensaje nuevo sobre el icono de General' : 'B no vio el punto de mensaje nuevo en el icono')
      const opened = await openApp(B, 'General')
      const got = opened && (await B.waitFor({ sel: '.msg-content', text: token }, 10000, null))
      add('live-realtime-delivery', got, got ? 'B recibio el mensaje de A en vivo (Socket.IO real entre dos usuarios)' : 'B no recibio el mensaje de A')
      await sleep(600)
      await goHome(B)
      const cleared = !(await B.live('exists', { within: '.os-launcher', sel: '.app-icon-btn .app-icon-dot', text: 'General' }))
      add('live-unread-cleared', cleared, cleared ? 'al abrir General el punto de no leido se apaga' : 'el punto de no leido sigue tras abrir General')
    })
    // B responde con A en el escritorio: A ve el punto y el mensaje.
    await guarded(add, 'live-realtime-reply', async () => {
      await goHome(A)
      await A.moveAway()
      await openApp(B, 'General')
      await B.waitFor({ sel: '.msg-textarea' }, 8000, 'compositor de B')
      await B.click({ sel: '.msg-textarea' }, { wait: 300 })
      await B.typeText(`reply from client ${token}`)
      await B.key('Enter', { wait: 200 })
      const dotA = await A.waitFor({ within: '.os-launcher', sel: '.app-icon-btn .app-icon-dot' }, 10000, null)
      add('live-realtime-reply', dotA, dotA ? 'A (en el escritorio) ve el punto de mensaje nuevo cuando B responde' : 'A no recibio la respuesta de B')
      await goHome(B)
    })

    // ------------------------------------------------------------------ borrador por sala
    await guarded(add, 'live-draft-per-room', async () => {
      await openApp(A, 'General')
      await A.waitFor({ sel: '.msg-textarea' }, 8000, 'compositor')
      await A.click({ sel: '.msg-textarea' }, { wait: 300 })
      await A.typeText('draft for the general room')
      await goHome(A)
      await openApp(A, 'Inbox')
      await A.waitFor({ sel: '.user-card' }, 12000, 'tarjetas del Buzon')
      await sleep(900)
      await A.click({ sel: '.user-card', text: 'iso-agent' }, { wait: 900 })
      await A.waitFor({ sel: '.msg-textarea' }, 8000, 'compositor del chat directo')
      const other = await A.live('value', { sel: '.msg-textarea' })
      await goHome(A)
      await openApp(A, 'General')
      await A.waitFor({ sel: '.msg-textarea' }, 8000, 'compositor')
      await sleep(500)
      const kept = await A.live('value', { sel: '.msg-textarea' })
      const ok = other === '' && kept === 'draft for the general room'
      add('live-draft-per-room', ok, ok ? 'el borrador de General se conserva al ir a otra sala y volver, y la otra sala empieza vacia' : `otra sala: ${JSON.stringify(other)}; General al volver: ${JSON.stringify(kept)}`)
      // Se borra el borrador para dejar el compositor limpio.
      await A.click({ sel: '.msg-textarea' }, { wait: 200 })
      for (let i = 0; i < 30; i++) await A.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }), await A.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
      await sample()
    })

    // ------------------------------------------------------------------ (g) emoji, (a) clic fuera del emoji, (c) Escape
    await guarded(add, 'live-emoji-insert', async () => {
      await A.click({ sel: '.msg-textarea' }, { wait: 200 })
      await A.click({ sel: 'button[aria-label="Emojis"]' }, { wait: 600 })
      const open = await A.live('exists', { sel: '.emoji-picker' })
      const first = await A.live('text', { sel: '.emoji-picker__btn' })
      await A.click({ sel: '.emoji-picker__btn' }, { wait: 500 })
      const value = await A.live('value', { sel: '.msg-textarea' })
      const closed = !(await A.live('exists', { sel: '.emoji-picker' }))
      add('live-emoji-insert', open && first && value && value.includes(first) && closed, open && value && value.includes(first) ? `el emoji ${first} se inserta en el campo del shadow y el selector se cierra` : `picker ${open}, emoji ${first}, valor ${JSON.stringify(value)}, cerrado ${closed}`)
    })
    await guarded(add, 'live-outside-click-emoji', async () => {
      await A.click({ sel: 'button[aria-label="Emojis"]' }, { wait: 600 })
      await A.click({ sel: '.emoji-picker__tab', nth: 1 }, { wait: 400 })
      const stays = await A.live('exists', { sel: '.emoji-picker' })
      await A.click(OUTSIDE, { wait: 500 })
      const closed = !(await A.live('exists', { sel: '.emoji-picker' }))
      add('live-outside-click-emoji', stays && closed, `clic dentro (pestana): ${stays ? 'sigue abierto' : 'SE CERRO'}; clic fuera: ${closed ? 'se cierra' : 'SIGUE ABIERTO'}`)
    })
    await guarded(add, 'live-escape-emoji', async () => {
      await A.click({ sel: 'button[aria-label="Emojis"]' }, { wait: 600 })
      const open = await A.live('exists', { sel: '.emoji-picker' })
      await A.key('Escape', { wait: 500 })
      const closed = !(await A.live('exists', { sel: '.emoji-picker' }))
      add('live-escape-emoji', open && closed, open && closed ? 'Escape con el foco dentro del widget cierra el selector de emojis' : `abierto ${open}, cerrado tras Escape ${closed}`)
    })
    // Se limpia el campo del emoji insertado.
    await A.click({ sel: '.msg-textarea' }, { wait: 200 })
    for (let i = 0; i < 6; i++) { await A.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); await A.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }) }

    // ------------------------------------------------------------------ (M3) JavaScript hostil del host: entrada real dentro del widget
    await guarded(add, 'live-input-isolation', async () => {
      const notes = []
      const info = []
      const area = { sel: '.msg-textarea' }
      const expectEq = (what, actual, expected) => { if (actual !== expected) notes.push(`${what}: ${JSON.stringify(actual)} (esperado ${JSON.stringify(expected)})`) }
      const raw = async (key, code, vk) => { await A.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk }); await A.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk }) }
      await A.live('siteJsReset')
      const scrollBase = await pageValue(A, 'scrollY')
      // Teclear a, espacio, b, / y c con pulsaciones reales con texto (el atajo del sitio no debe comerse espacio ni "/").
      await A.click(area, { wait: 300 })
      // El compositor puede traer texto de pasos anteriores: se vacia antes de medir.
      await A.command('selectAll')
      await raw('Backspace', 'Backspace', 8)
      expectEq('compositor vacio antes de teclear', await A.live('value', area), '')
      await A.typeKeys('a b/c')
      expectEq('teclear a, espacio, b, / y c', await A.live('value', area), 'a b/c')
      // Flechas y texto insertado (beforeinput no debe poder cancelarse).
      await A.key('ArrowLeft', { wait: 60 })
      await A.key('ArrowLeft', { wait: 60 })
      await A.typeText('XY')
      expectEq('dos flechas a la izquierda y texto insertado', await A.live('value', area), 'a bXY/c')
      // Portapapeles real (candado: el portapapeles de Chrome es uno por navegador y las ejecuciones corren en paralelo).
      await withClipboardLock(async () => {
        await A.command('selectAll')
        await A.command('copy')
        await A.key('ArrowRight', { wait: 60 })
        await A.command('paste', 150)
      })
      expectEq('copiar y pegar', await A.live('value', area), 'a bXY/ca bXY/c')
      await withClipboardLock(async () => {
        await A.command('selectAll')
        await A.command('cut')
        await A.command('paste', 150)
      })
      expectEq('cortar y pegar', await A.live('value', area), 'a bXY/ca bXY/c')
      // Tab saca el foco del campo hacia otro elemento del widget; Escape y las flechas no rompen nada.
      await A.key('Tab', { wait: 150 })
      if (await A.live('activeMatches', '.msg-textarea')) notes.push('Tab no movio el foco fuera del campo dentro del widget')
      const act = await A.live('active')
      if (!act || !act.shadowEl) notes.push(`tras Tab el foco no esta dentro del widget (activo: ${act ? act.shadow : '?'})`)
      await A.key('Escape', { wait: 100 })
      await A.key('ArrowDown', { wait: 60 })
      await A.key('ArrowUp', { wait: 60 })
      // Se limpia el campo.
      await A.click(area, { wait: 200 })
      await A.command('selectAll')
      await raw('Backspace', 'Backspace', 8)
      expectEq('campo vacio tras borrar', await A.live('value', area), '')
      // Seleccion de texto por arrastre sobre una burbuja larga (el sitio cancela mousedown, pointerdown y selectstart).
      await A.locate({ sel: '.msg-content', text: 'Lorem ipsum', nth: 0 }, true)
      const body = await A.live('rect', { sel: '.msg-content', text: 'Lorem ipsum', nth: 0 }, false)
      if (!body) notes.push('no hay una burbuja larga para seleccionar texto')
      else {
        const left = body.x - Math.round(body.w / 2)
        const top = body.y - Math.round(body.h / 2)
        await A.drag(left + 4, top + 8, left + Math.min(body.w - 6, 160), top + 8)
        const selected = await A.live('selection')
        if (!selected || selected.length < 3) notes.push(`arrastrar para seleccionar no selecciono texto del widget (${JSON.stringify(selected)})`)
        else info.push(`seleccion por arrastre ${JSON.stringify(selected.slice(0, 24))}`)
        await A.click(OUTSIDE, { wait: 300 })
      }
      // Rueda sobre la lista de mensajes: se desplaza el chat (el sitio hace preventDefault en wheel no pasivo) y la pagina no se mueve.
      const list = await A.live('rect', { sel: '.msg-list' }, false)
      if (!list) notes.push('no se encontro la lista de mensajes')
      else {
        const before = await A.live('scrollTop', { sel: '.msg-list' })
        await A.wheel(list.x, list.y, -400, 800)
        const after = await A.live('scrollTop', { sel: '.msg-list' })
        if (!(before !== null && after !== null && after < before)) notes.push(`la rueda no desplazo la lista de mensajes (scrollTop ${before} -> ${after})`)
        else info.push(`la rueda desplaza el chat (scrollTop ${before} -> ${after})`)
      }
      const scrollNow = await pageValue(A, 'scrollY')
      if (scrollNow !== scrollBase) notes.push(`la pagina se desplazo (scrollY ${scrollBase} -> ${scrollNow})`)
      // Ningun manejador global del sitio vio eventos del widget (los detuvo el host).
      const counts = await A.live('siteJs')
      const leaks = counts ? Object.entries(counts).filter(([, v]) => v > 0).map(([k, v]) => `${k} x${v}`) : []
      if (leaks.length) notes.push(`manejadores del sitio dispararon con eventos del widget: ${leaks.join(', ')}`)
      else info.push(counts ? '0 llamadas de los manejadores globales del sitio' : 'la pagina no trae manejadores hostiles (control)')
      add('live-input-isolation', notes.length === 0, notes.length ? notes.join('; ') : `en el compositor y el chat: teclear "a b/c" con texto, flechas, insertText, copiar, cortar y pegar, Tab, Escape, ${info.join(', ')}`)
    })

    // ------------------------------------------------------------------ (a) clic fuera del menu de mensaje y (b) en tactil
    await guarded(add, 'live-outside-click-message-menu', async () => {
      await A.hover({ sel: '.msg-row', nth: -3 }, 300)
      await A.click({ sel: '.msg-menu-btn', nth: -3 }, { wait: 500 })
      const open = await A.live('exists', { sel: '.msg-menu-dropdown' })
      await clickInsideEdge(A, { sel: '.msg-menu-dropdown' })
      const stays = await A.live('exists', { sel: '.msg-menu-dropdown' })
      await A.click(OUTSIDE, { wait: 500 })
      const closed = !(await A.live('exists', { sel: '.msg-menu-dropdown' }))
      add('live-outside-click-message-menu', open && stays && closed, `abre ${open}; clic dentro: ${stays ? 'sigue abierto' : 'SE CERRO'}; clic fuera: ${closed ? 'se cierra' : 'SIGUE ABIERTO'}`)
    })
    await guarded(add, 'live-escape-message-menu', async () => {
      await A.hover({ sel: '.msg-row', nth: -3 }, 300)
      await A.click({ sel: '.msg-menu-btn', nth: -3 }, { wait: 500 })
      const open = await A.live('exists', { sel: '.msg-menu-dropdown' })
      await A.key('Escape', { wait: 500 })
      const closed = !(await A.live('exists', { sel: '.msg-menu-dropdown' }))
      add('live-escape-message-menu', open && closed, open && closed ? 'Escape con el foco en el widget cierra el menu de opciones del mensaje' : `abierto ${open}, cerrado ${closed}`)
    })

    // ------------------------------------------------------------------ (f) seleccion de texto en una burbuja
    await guarded(add, 'live-text-selection', async () => {
      // Control positivo: un clic simple en la burbuja la selecciona (aparece el chevron fijo).
      const row = { sel: '.msg-row', nth: -4 }
      await A.click({ sel: '.msg-bubble', nth: -4 }, { wait: 300 })
      const toggledOn = await A.live('exists', { sel: '.msg-menu-btn--shown' })
      await A.click({ sel: '.msg-bubble', nth: -4 }, { wait: 300 })
      const toggledOff = !(await A.live('exists', { sel: '.msg-menu-btn--shown' }))
      // Arrastrar para seleccionar texto dentro de una burbuja larga.
      const longRow = await A.locate({ sel: '.msg-bubble', text: 'Lorem ipsum', nth: 0 })
      const body = longRow ? await A.locate({ sel: '.msg-content', text: 'Lorem ipsum', nth: 0 }, false) : null
      void row
      if (!body) { add('live-text-selection', false, 'no se encontro una burbuja larga para seleccionar texto'); return }
      await A.moveTo(body.l + 4, body.t + 8)
      await A.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: body.l + 4, y: body.t + 8, button: 'left', buttons: 1, clickCount: 1 })
      await A.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: body.l + Math.min(body.w - 6, 160), y: body.t + 8, button: 'left', buttons: 1 })
      await A.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: body.l + Math.min(body.w - 6, 160), y: body.t + 8, button: 'left', buttons: 0, clickCount: 1 })
      await sleep(300)
      const selected = await A.live('selection')
      const rowSelected = await A.live('exists', { sel: '.msg-menu-btn--shown' })
      add('live-text-selection', toggledOn && toggledOff && selected.length > 3 && !rowSelected,
        `clic simple alterna la seleccion de la burbuja (${toggledOn && toggledOff}); arrastre selecciona ${JSON.stringify(selected.slice(0, 30))} y la burbuja ${rowSelected ? 'QUEDO SELECCIONADA (fallo)' : 'no alterna su seleccion'}`)
      await A.click(OUTSIDE, { wait: 300 })
    })

    // ------------------------------------------------------------------ (h) visor de imagen
    await guarded(add, 'live-image-viewer', async () => {
      if (!(await A.click({ sel: 'img.msg-attachment-img', nth: 0 }, { wait: 1400 }))) { add('live-image-viewer', false, 'no hay imagen en General'); return }
      const open = await A.live('exists', { sel: '.image-lightbox__img' })
      const rect = await A.live('rect', { sel: '.image-lightbox__img' }, false)
      const hasButtons = (await A.live('count', { sel: '.image-lightbox__btn' })) === 3
      const focusInside = await A.live('exists', { sel: '.image-lightbox' })
      await A.key('Escape', { wait: 1200 })
      const closed = !(await A.live('exists', { sel: '.image-lightbox' }))
      add('live-image-viewer', open && rect && rect.w > 100 && hasButtons && closed && focusInside, `abre (${open}), imagen ${rect ? rect.w + 'x' + rect.h : '?'}, 3 botones (${hasButtons}), Escape lo cierra (${closed}); el visor no tiene control de zoom propio: la apertura es el zoom animado desde la miniatura`)
    })

    // ------------------------------------------------------------------ Tickets: (i) busqueda, filtros y paginas; (a) menu de tamano; (c) Escape
    await guarded(add, 'live-tickets-search-filters-pagination', async () => {
      if (!(await openApp(A, 'Tickets'))) { add('live-tickets-search-filters-pagination', false, 'no se pudo abrir Tickets'); return }
      await A.waitFor({ sel: '.ticket-card' }, 12000, 'tarjetas')
      await sleep(1400)
      await sample()
      const countText = async () => (await A.live('text', { sel: '.size-menu__btn' })) || ''
      const parse = (s) => { const m = /(\d+)\s*(?:of|de)\s*(\d+)/.exec(s); return m ? { shown: Number(m[1]), total: Number(m[2]) } : null }
      const initial = parse(await countText())
      // Busqueda flotante
      await A.click({ sel: '.tickets-bar__search .bar-icon-btn' }, { wait: 500 })
      const popOpen = await A.live('exists', { sel: '.search-pop__input' })
      const focusIn = await A.live('activeMatches', '.search-pop__input')
      await A.typeText('invoice', 700)
      await sleep(600)
      const searched = parse(await countText())
      const cardsAfterSearch = await A.live('texts', { sel: '.ticket-card__title' })
      const allMatch = cardsAfterSearch.length > 0 && cardsAfterSearch.every((x) => /invoice/i.test(x))
      await A.key('Escape', { wait: 500 })
      const popClosed = !(await A.live('exists', { sel: '.search-pop' }))
      // Limpiar la busqueda
      await A.click({ sel: '.tickets-bar__search .bar-icon-btn' }, { wait: 500 })
      await A.click({ sel: '.search-pop__clear' }, { wait: 700 })
      await A.key('Escape', { wait: 500 })
      const restored = parse(await countText())
      // Filtros plegables: activar solo el estado "Pending"
      await A.click({ sel: '.tickets-bar__toggle' }, { wait: 800 })
      const panelOpen = await A.live('exists', { sel: '.tickets-panel' })
      await A.click({ sel: '.tickets-link', text: 'Clear' }, { wait: 500 })
      await A.click({ sel: '.tickets-panel__pills button', text: 'Pending' }, { wait: 800 })
      const filtered = parse(await countText())
      await A.click({ sel: '.tickets-link', text: 'All' }, { wait: 800 })
      await A.click({ sel: '.tickets-bar__toggle' }, { wait: 800 })
      // Paginacion
      const first1 = await A.live('text', { sel: '.ticket-card__title', nth: 0 })
      await A.click({ sel: '.pagination__btn', text: '2', exact: true }, { wait: 1000 })
      await sleep(900)
      const first2 = await A.live('text', { sel: '.ticket-card__title', nth: 0 })
      const page2 = await A.live('exists', { sel: '.pagination__btn--active', text: '2' })
      await A.click({ sel: '.pagination__btn', text: '1', exact: true }, { wait: 900 })
      const ok = initial && searched && restored && filtered && popOpen && focusIn && searched.shown < initial.shown && allMatch && popClosed
        && restored.shown === initial.shown && panelOpen && filtered.shown < initial.shown && filtered.shown > 0 && page2 && first1 !== first2
      add('live-tickets-search-filters-pagination', ok,
        `total ${initial && initial.shown}/${initial && initial.total}; busqueda "invoice": ${searched && searched.shown} (todas coinciden: ${allMatch}, foco en el campo: ${focusIn}); limpiar: ${restored && restored.shown}; filtro Pending: ${filtered && filtered.shown}; pagina 2 activa (${page2}) con otra primera tarjeta (${first1 !== first2})`)
    })
    await guarded(add, 'live-outside-click-size-menu', async () => {
      await A.click({ sel: '.size-menu__btn' }, { wait: 500 })
      const open = await A.live('exists', { sel: '.size-menu__list' })
      await A.click({ sel: '.size-menu__title' }, { wait: 400 })
      const stays = await A.live('exists', { sel: '.size-menu__list' })
      await A.click(OUTSIDE, { wait: 500 })
      const closed = !(await A.live('exists', { sel: '.size-menu__list' }))
      add('live-outside-click-size-menu', open && stays && closed, `abre ${open}; clic dentro: ${stays ? 'sigue abierto' : 'SE CERRO'}; clic fuera: ${closed ? 'se cierra' : 'SIGUE ABIERTO'}`)
    })
    await guarded(add, 'live-escape-size-menu', async () => {
      await A.click({ sel: '.size-menu__btn' }, { wait: 500 })
      const open = await A.live('exists', { sel: '.size-menu__list' })
      await A.key('Escape', { wait: 500 })
      const closed = !(await A.live('exists', { sel: '.size-menu__list' }))
      add('live-escape-size-menu', open && closed, open && closed ? 'Escape con el foco en el menu cierra el menu de tamano de pagina' : `abierto ${open}, cerrado ${closed}`)
    })
    // Escape con el foco en la PAGINA: el menu del widget no se cierra.
    await guarded(add, 'live-escape-page-focus-ignored', async () => {
      await A.click({ sel: '.size-menu__btn' }, { wait: 500 })
      const open = await A.live('exists', { sel: '.size-menu__list' })
      const moved = await A.live('focusPageEl', 'host-focus')
      await A.key('Escape', { wait: 600 })
      const still = await A.live('exists', { sel: '.size-menu__list' })
      const pageActive = await pageValue(A, 'active')
      add('live-escape-page-focus-ignored', open && moved && still, open && moved && still ? 'Escape con el foco en un elemento de la pagina NO cierra el menu del widget' : `abierto ${open}, foco movido ${moved}, sigue abierto ${still}, foco ${pageActive}`)
      await A.click(OUTSIDE, { wait: 500 })
    })

    // ------------------------------------------------------------------ Usuarios: (a) menu de tarjeta, (d) ConfirmDialog, (i) busqueda y paginas
    await guarded(add, 'live-outside-click-card-menu', async () => {
      if (!(await openApp(A, 'Users'))) { add('live-outside-click-card-menu', false, 'no se pudo abrir Usuarios'); return }
      await A.waitFor({ sel: '.user-card' }, 12000, 'tarjetas de usuarios')
      await sleep(1400)
      await sample()
      const open = await openCardMenu(A, 3)
      await clickInsideEdge(A, { sel: '.user-menu' })
      const stays = await A.live('exists', { sel: '.user-menu' })
      await A.click(OUTSIDE, { wait: 500 })
      const closed = !(await A.live('exists', { sel: '.user-menu' }))
      add('live-outside-click-card-menu', open && stays && closed, `abre ${open}; clic dentro: ${stays ? 'sigue abierto' : 'SE CERRO'}; clic fuera: ${closed ? 'se cierra' : 'SIGUE ABIERTO'}`)
    })
    await guarded(add, 'live-dialog', async () => {
      const inertBase = await A.live('inertCount')
      const opener = await openCardMenu(A, 3)
      if (!opener) { add('live-dialog-focus', false, 'no abrio el menu de la tarjeta'); return }
      await A.click({ sel: '.user-menu__item', text: 'Deactivate' }, { wait: 1300 })
      const dialog = await A.live('exists', { sel: '.dialog' })
      const inertOpen = await A.live('inertCount')
      add('live-dialog-focus', dialog && (await A.live('activeMatches', '.dialog__btn--safe')), dialog ? 'foco inicial en Cancelar' : 'el dialogo no abrio')
      add('live-dialog-inert', dialog && inertOpen > inertBase, `con el dialogo abierto hay ${inertOpen} elemento(s) inertes (el resto del widget) frente a ${inertBase} sin dialogo (el panel de detalle oculto de la lista es inerte por diseno)`)
      const seq = []
      for (const [k, shift] of [['Tab', false], ['Tab', false], ['Tab', false], ['Tab', true], ['Tab', true]]) {
        await A.key(k, { shift, wait: 200 })
        seq.push((await A.live('active')).shadow)
      }
      const inside = await A.val(`(() => { const r = window.__live.sh(); const a = r.activeElement; return Boolean(a && a.closest('.dialog')) })()`, false)
      const confirmOnTab = /dialog__btn/.test(seq[0]) && /--safe/.test(seq[0]) === false
      const wrapped = /--safe/.test(seq[1]) && /--safe/.test(seq[1]) // 2 botones: Tab, Tab vuelve a Cancelar
      void wrapped
      add('live-dialog-trap', inside && seq.every((s) => /dialog/.test(s)), `Tab y Shift+Tab quedan dentro del dialogo: ${seq.join(' > ')}`)
      void confirmOnTab
      await A.key('Escape', { wait: 1200 })
      const gone = !(await A.live('exists', { sel: '.dialog' }))
      add('live-dialog-escape', gone, gone ? 'Escape cancela y cierra el dialogo' : 'el dialogo sigue abierto tras Escape')
      await A.waitExpr(`window.__live.inertCount() === ${inertBase}`, 4000)
      const active = await A.live('active')
      const inertAfter = await A.live('inertCount')
      const inertWho = inertAfter ? (await A.live('inertSelectors')).join(', ') : ''
      const returned = active.shadowEl && /user-card|users-scroll/.test(active.shadow)
      add('live-dialog-focus-return', returned, returned ? `al cerrar el foco vuelve a la lista (${active.shadow})` : `el foco quedo en ${active.shadow}`)
      add('live-dialog-inert-released', inertAfter === inertBase, inertAfter === inertBase ? `al cerrar el dialogo vuelve a haber ${inertBase} inerte(s): solo el panel de detalle oculto de la lista` : `${inertAfter} elementos inertes (antes ${inertBase}): ${inertWho}`)
    })
    await guarded(add, 'live-users-search-filters-pagination', async () => {
      const countText = async () => (await A.live('text', { sel: '.size-menu__btn' })) || ''
      const parse = (s) => { const m = /(\d+)\s*(?:of|de)\s*(\d+)/.exec(s); return m ? { shown: Number(m[1]), total: Number(m[2]) } : null }
      const initial = parse(await countText())
      await A.click({ sel: '.tickets-bar__search .bar-icon-btn' }, { wait: 500 })
      await A.waitFor({ sel: '.search-pop__input' }, 4000, 'campo de busqueda de Usuarios')
      await A.typeText('member-0', 600)
      await sleep(600)
      const searched = parse(await countText())
      await A.key('Escape', { wait: 400 })
      await A.click({ sel: '.tickets-bar__search .bar-icon-btn' }, { wait: 500 })
      await A.click({ sel: '.search-pop__clear' }, { wait: 700 })
      await A.key('Escape', { wait: 500 })
      const first1 = await A.live('text', { sel: '.user-card__name', nth: 0 })
      await A.click({ sel: '.pagination__btn', text: '2', exact: true }, { wait: 1000 })
      await sleep(900)
      const first2 = await A.live('text', { sel: '.user-card__name', nth: 0 })
      await A.click({ sel: '.pagination__btn', text: '1', exact: true }, { wait: 900 })
      const ok = initial && searched && searched.shown < initial.shown && searched.shown > 0 && first1 !== first2
      add('live-users-search-filters-pagination', ok, `usuarios ${initial && initial.shown}/${initial && initial.total}; busqueda "member-0": ${searched && searched.shown}; pagina 2 con otra primera tarjeta (${first1 !== first2})`)
    })

    // ------------------------------------------------------------------ Buzon: filtros
    await guarded(add, 'live-inbox-filters', async () => {
      if (!(await openApp(A, 'Inbox'))) { add('live-inbox-filters', false, 'no se pudo abrir el Buzon'); return }
      await A.waitFor({ sel: '.user-card' }, 12000, 'tarjetas del Buzon')
      await sleep(1200)
      await sample()
      const countText = async () => (await A.live('text', { sel: '.size-menu__btn' })) || ''
      const parse = (s) => { const m = /(\d+)\s*(?:of|de)\s*(\d+)/.exec(s); return m ? { shown: Number(m[1]), total: Number(m[2]) } : null }
      const initial = parse(await countText())
      await A.click({ sel: '.tickets-bar__toggle' }, { wait: 800 })
      const open = await A.live('exists', { sel: '.tickets-panel' })
      await A.click({ sel: '.tickets-panel__pills button' }, { wait: 800 })
      const filtered = parse(await countText())
      await A.click({ sel: '.tickets-bar__toggle' }, { wait: 700 })
      add('live-inbox-filters', open && initial && filtered && filtered.shown !== initial.shown, `Buzon ${initial && initial.shown}/${initial && initial.total}; panel abierto (${open}); con un filtro: ${filtered && filtered.shown}`)
    })

    // ------------------------------------------------------------------ (b) seleccion en tactil (pagina T)
    await guarded(add, 'live-selection-touch', async () => {
      const canHover = await T.val(`window.matchMedia('(hover: hover) and (pointer: fine)').matches`, null)
      const ok = await login(T, env.creds.admin)
      if (!ok) { add('live-selection-touch', false, `login de la pagina tactil fallido: ${T.notes.slice(-2).join('; ')}`); return }
      if (canHover) { add('live-selection-touch', false, 'la emulacion tactil no desactiva (hover: hover) and (pointer: fine): las tarjetas abren el detalle en lugar de seleccionarse'); return }
      await openApp(T, 'Users')
      await T.waitFor({ sel: '.user-card' }, 12000, 'tarjetas')
      await sleep(1300)
      // Tarjeta: un toque la selecciona; tocar su boton de opciones no la deselecciona; tocar fuera si.
      await T.click({ sel: '.user-card', nth: 2 }, { wait: 500 })
      const sel1 = await T.live('exists', { sel: '.user-card--selected' })
      await T.click({ sel: '.user-card--selected .user-card__menu-btn' }, { wait: 500 })
      const menu = await T.live('exists', { sel: '.user-menu' })
      const sel2 = await T.live('exists', { sel: '.user-card--selected' })
      await T.click(OUTSIDE, { wait: 500 })
      const sel3 = await T.live('exists', { sel: '.user-card--selected' })
      // Mensaje: un toque lo selecciona; tocar su chevron no lo deselecciona; tocar fuera si.
      await openApp(T, 'General')
      await T.waitFor({ sel: '.msg-bubble' }, 12000, 'burbujas')
      await sleep(900)
      await T.click({ sel: '.msg-bubble', nth: -3 }, { wait: 500 })
      const m1 = await T.live('exists', { sel: '.msg-menu-btn--shown' })
      await T.click({ sel: '.msg-menu-btn--shown' }, { wait: 500 })
      const mMenu = await T.live('exists', { sel: '.msg-menu-dropdown' })
      const m2 = await T.live('exists', { sel: '.msg-menu-btn--shown' })
      await T.click(OUTSIDE, { wait: 500 })
      const m3 = await T.live('exists', { sel: '.msg-menu-btn--shown' })
      const all = sel1 && menu && sel2 && !sel3 && m1 && mMenu && m2 && !m3
      add('live-selection-touch', all, `tarjeta: selecciona ${sel1}, sigue seleccionada al tocar su menu ${sel2} (menu ${menu}), tocar fuera deselecciona ${!sel3}; mensaje: selecciona ${m1}, sigue seleccionado al tocar su chevron ${m2} (menu ${mMenu}), tocar fuera deselecciona ${!m3}`)
    })

    // ------------------------------------------------------------------ (n) historial y storage de la pagina (con sesion y tras navegar por las apps)
    await guarded(add, 'live-history-storage', async () => {
      const apps = ROLE_APPS.admin
      for (const label of apps) {
        if (['General', 'Tickets', 'Users', 'Inbox'].includes(label)) continue
        await openApp(A, label)
        await sleep(900)
        await sample()
      }
      await goHome(A)
      await sample()
      const before = await A.live('before')
      const now = await A.live('page')
      const bad = []
      if (now.historyLength !== before.historyLength) bad.push(`history.length ${before.historyLength} -> ${now.historyLength}`)
      if (now.href !== before.href) bad.push(`location.href ${before.href} -> ${now.href}`)
      if (now.historyCalls.length) bad.push(`llamadas a history.*: ${now.historyCalls.join(',')}`)
      const foreign = now.local.filter((k) => !k.startsWith('suportum:'))
      if (foreign.length) bad.push(`localStorage con claves ajenas: ${foreign.join(',')}`)
      if (now.session.length) bad.push(`sessionStorage no vacio: ${now.session.join(',')}`)
      if (now.cookie !== '') bad.push(`document.cookie no vacio: "${now.cookie}"`)
      if (now.title !== before.title) bad.push('document.title cambio')
      add('live-history-storage', bad.length === 0, bad.length ? bad.join('; ') : `history.length ${now.historyLength} y location.href intactos tras navegar por las apps; localStorage solo suportum:* (${now.local.join(', ') || 'ninguna'}); sessionStorage y document.cookie vacios`)
      // Propiedades nuevas en window (salvo las del verificador).
      const names = await A.val(`Object.getOwnPropertyNames(window)`, [])
      const added = names.filter((n) => !before.windowProps.includes(n) && !/^__isolation$|^__ISOLATION|^__live$|^__REACT_DEVTOOLS|^\$Refresh|^__vite/i.test(n))
      add('live-no-globals', added.length === 0, added.length ? `propiedades nuevas en window: ${added.join(', ')}` : 'el widget con sesion iniciada no agrega propiedades a window')
    })
    await guarded(add, 'live-scroll-stable', async () => {
      const base = scroll[0]
      const same = scroll.filter((y) => y !== null).every((y) => y === base)
      add('live-scroll-stable', base > 0 && same, base > 0 ? (same ? `scrollY ${base} intacto en ${scroll.length} muestras (abrir, enfocar campos, login, navegar por las apps, teclear, menus, dialogos)` : `scrollY cambio: ${[...new Set(scroll)].join(', ')}`) : 'la pagina no estaba scrolleada (no concluyente)')
    })

    // ------------------------------------------------------------------ (j) aviso de sesion vencida (al final de A)
    await guarded(add, 'live-session-expired', async () => {
      await goHome(A)
      await A.live('expireSession', 12000)
      await openApp(A, 'Orders')
      const shown = await A.waitFor({ sel: '.session-notice' }, 10000, null)
      add('live-session-expired-notice', shown, shown ? 'con un 401 en una peticion de la API aparece el aviso de sesion vencida' : 'no aparecio el aviso de sesion vencida')
      if (!shown) return
      await sleep(900)
      const focusOk = await A.live('activeMatches', '.session-notice__ok')
      await A.click({ sel: '.session-notice__ok' }, { wait: 1200 })
      const closed = await A.waitGone({ sel: '.session-notice' }, 5000)
      const loginShown = await A.waitFor({ sel: '#login-email' }, 8000, null)
      add('live-session-expired-ok', closed && loginShown, `el foco entra en Ok (${focusOk}); el boton Ok lo cierra (${closed}) y vuelve al login (${loginShown})`)
    })

    // ------------------------------------------------------------------ (k) teclado virtual: no medible
    skip('live-virtual-keyboard', 'no medible en esta corrida (sin dispositivo): el teclado virtual de iOS y Android requiere hardware real. Ver spec 11.7')

    // ------------------------------------------------------------------ (q) tema
    await guarded(add, 'live-theme', async () => {
      const info = await B.val(`(() => { const r = window.__live.sh(); const t = r.querySelector('.theme-crew-dragon, .theme-light-clean'); if (!t) return null; const v = getComputedStyle(t).getPropertyValue('--color-bg-base').trim(); return { cls: t.className, v, bg: getComputedStyle(t).backgroundColor, fg: getComputedStyle(t).color } })()`, null)
      const want = job.theme === 'light' ? 'theme-light-clean' : 'theme-crew-dragon'
      const lum = (c) => { const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c || ''); return m ? (Number(m[1]) + Number(m[2]) + Number(m[3])) / 3 : -1 }
      const fgLum = info ? lum(info.fg) : -1
      // El color de texto es el contrario al fondo: claro sobre oscuro, oscuro sobre claro.
      const ok = Boolean(info) && info.cls.includes(want) && fgLum >= 0 && ((fgLum > 128) === (job.theme !== 'light'))
      add('live-theme', ok, info ? `tema ${job.theme}: clase ${info.cls.split(' ').find((c) => c.startsWith('theme-'))}, texto con luminancia ${Math.round(fgLum)}, --color-bg-base ${info.v}; el recorrido completo se repite en los dos temas` : 'no se encontro el contenedor del tema')
    })

    // ------------------------------------------------------------------ (o) listeners y (p) conexiones y temporizadores al desmontar (B, con sesion)
    await guarded(add, 'live-listeners-cleaned', async () => {
      const wsBefore = { created: B.ws.created, open: B.ws.open.size }
      const toApi = B.ws.urls.filter((u) => u.includes(`:${backend.port}`)).length
      const reqBefore = B.requests.length
      const timersBefore = await B.live('timers')
      const un = await B.live('unmount')
      if (!un) { add('live-listeners-cleaned', false, 'no se pudo desmontar el widget de B'); return }
      const leaked = un.report.leaked
      add('live-listeners-cleaned', leaked.length === 0 && un.report.registered.length > 0, leaked.length ? `listeners que siguen tras desmontar: ${leaked.join(', ')}` : `${un.report.registered.length} listener(s) del widget sobre window/document (${[...new Set(un.report.registered)].join(', ')}) y 0 tras desmontar con la sesion iniciada`)
      add('live-unmount-clean', un.hostGone && !un.popoverOpen, un.hostGone && !un.popoverOpen ? 'el host sale del documento y no queda ningun popover abierto' : `host presente: ${!un.hostGone}; popover abierto: ${un.popoverOpen}`)
      await sleep(3500)
      const openWs = [...B.ws.open].filter((id) => String(B.ws.byId.get(id) || '').includes(`:${backend.port}`)).length
      const newReq = B.requests.slice(reqBefore).filter((r) => r.url.includes(`:${backend.port}`)).length
      const timersAfter = await B.live('timers')
      // Los intervalos del cliente HMR de Vite (solo en el servidor de desarrollo) no son del widget.
      timersAfter.origins = timersAfter.origins.filter((o) => !o.includes('/@vite/client'))
      timersAfter.liveIntervals = timersAfter.origins.length
      add('live-sockets-closed', wsBefore.created >= 0 && toApi >= 1 && openWs === 0, openWs === 0 ? `el socket (${toApi} conexion/es al backend) se cierra al desmontar: 0 abiertos y ${newReq} peticiones nuevas al backend en 3,5 s` : `${openWs} WebSocket(s) siguen abiertos tras desmontar`)
      const grewTimers = timersAfter.timeouts + timersAfter.intervals - (timersBefore.timeouts + timersBefore.intervals)
      add('live-timers-cleaned', timersAfter.liveIntervals === 0 && newReq === 0, `setInterval vivos tras desmontar: ${timersAfter.liveIntervals}${timersAfter.liveIntervals ? ' (' + timersAfter.origins.join(' // ') + ')' : ''}; peticiones nuevas al backend: ${newReq} (temporizadores creados en la ventana, incluidos los del verificador y los del desmontaje: ${grewTimers}; los setTimeout unicos no se rastrean uno a uno)`)
    })

    // Resultado final en la pagina del usuario A (el runner lo lee de vuelta).
    for (const c of list) await A.live('addCheck', c.id, c.ok, c.detail)
    await A.live('finish', { fingerprintHash: '', diffs: [], extras: { backendPort: backend.port } })
    const readBack = await A.val('window.__ISOLATION_RESULT__ ? JSON.stringify(window.__ISOLATION_RESULT__.checks) : null', null)
    if (typeof readBack === 'string') {
      const parsed = JSON.parse(readBack)
      if (parsed.length !== list.length) out.notes.push(`window.__ISOLATION_RESULT__.checks tiene ${parsed.length} de ${list.length} checks`)
    } else out.notes.push('no se pudo leer window.__ISOLATION_RESULT__')
  } finally {
    out.notes.push(...A.notes.map((n) => `A: ${n}`), ...B.notes.map((n) => `B: ${n}`), ...T.notes.map((n) => `T: ${n}`))
    out.errors.push(...A.errors, ...B.errors, ...T.errors)
    await A.close()
    await B.close()
    await T.close()
    out.serverLog = backend.log()
    out.portFree = await backend.stop()
  }
  return out
}
