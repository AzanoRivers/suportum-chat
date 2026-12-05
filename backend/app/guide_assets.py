"""
CSS y JS inline de la pagina publica /guide. Autocontenido: sin CDN ni fuentes externas (fuentes del sistema).

Tema claro por defecto; en la primera visita respeta prefers-color-scheme y luego recuerda la eleccion en localStorage
(siempre envuelto en try/catch: el almacenamiento puede estar bloqueado). Todos los colores son variables CSS, asi el
diagrama SVG y los bloques de codigo se adaptan a ambos temas sin duplicar nada.
"""

# Se ejecuta en <head>, antes de pintar, para evitar el parpadeo del tema
THEME_BOOT_JS = (
    "(function(){var t=null;try{t=localStorage.getItem('suportum-guide-theme')}catch(e){}"
    "if(t!=='light'&&t!=='dark'){t=(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches)?'dark':'light'}"
    "document.documentElement.setAttribute('data-theme',t)})();"
)

CSS = """
:root {
  color-scheme: light;
  --bg: #f4f8fc; --surface: #ffffff; --surface-2: #eaf2fb; --border: #d5e1ee;
  --text: #14202e; --muted: #4c5f75; --heading: #0b1a2c;
  --accent: #0a62c9; --accent-strong: #084ea1; --accent-soft: #dcecff; --on-accent: #ffffff;
  --cyan: #08687d; --cyan-soft: #d9f3f9;
  --code-bg: #f0f5fa; --code-text: #14202e; --code-border: #d5e1ee;
  --focus: #b45309;
  --get-bg: #d8f3e1; --get-fg: #0a6428;
  --post-bg: #d9e8ff; --post-fg: #0b479e;
  --patch-bg: #ffe8cc; --patch-fg: #8f3a00;
  --delete-bg: #fde0e0; --delete-fg: #9a1717;
  --c-important-bg: #fff4d6; --c-important-bd: #c98a00; --c-important-fg: #5c3d00;
  --c-security-bg: #fde8e8; --c-security-bd: #c43434; --c-security-fg: #6a1414;
  --c-tip-bg: #def6ea; --c-tip-bd: #1e8a55; --c-tip-fg: #0d4a2c;
  --c-info-bg: #dcecff; --c-info-bd: #2a74d6; --c-info-fg: #0b2f63;
  --req-bg: #ffe3e3; --req-fg: #8f1a1a; --opt-bg: #e6ebf1; --opt-fg: #3d4d60;
  --hero-from: #e2f1ff; --hero-via: #eef0ff; --hero-to: #dff7fb;
  --shadow: 0 1px 2px rgba(15, 40, 80, .06), 0 4px 14px rgba(15, 40, 80, .06);
  --svg-box: #ffffff; --svg-line: #7b93ad; --svg-accent: #0a62c9; --svg-ok: #1e8a55; --svg-text: #14202e;
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --bg: #0b1220; --surface: #111a2b; --surface-2: #17233a; --border: #26354d;
  --text: #e3ebf5; --muted: #a3b5ca; --heading: #f3f7fc;
  --accent: #6db8ff; --accent-strong: #9ccfff; --accent-soft: #14304f; --on-accent: #06121f;
  --cyan: #5fd4ea; --cyan-soft: #10333b;
  --code-bg: #0a101c; --code-text: #e3ebf5; --code-border: #26354d;
  --focus: #fbbf24;
  --get-bg: #12372a; --get-fg: #7be3a7;
  --post-bg: #10305a; --post-fg: #9ccfff;
  --patch-bg: #43280d; --patch-fg: #ffbf73;
  --delete-bg: #4a1a1a; --delete-fg: #ffa3a3;
  --c-important-bg: #3b2d0a; --c-important-bd: #d9a21b; --c-important-fg: #fde7ab;
  --c-security-bg: #411818; --c-security-bd: #e06565; --c-security-fg: #ffd0d0;
  --c-tip-bg: #10382a; --c-tip-bd: #34b27a; --c-tip-fg: #c7f2de;
  --c-info-bg: #12294a; --c-info-bd: #5aa2f0; --c-info-fg: #cfe5ff;
  --req-bg: #4a1a1a; --req-fg: #ffb3b3; --opt-bg: #223048; --opt-fg: #b9c8db;
  --hero-from: #10243f; --hero-via: #141d3a; --hero-to: #0f2f3a;
  --shadow: 0 1px 2px rgba(0, 0, 0, .35), 0 4px 14px rgba(0, 0, 0, .3);
  --svg-box: #111a2b; --svg-line: #6f86a3; --svg-accent: #6db8ff; --svg-ok: #5fd89a; --svg-text: #e3ebf5;
}

*, *::before, *::after { box-sizing: border-box; }
html { scroll-behavior: smooth; scroll-padding-top: 72px; -webkit-text-size-adjust: 100%; }
@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } * { transition: none !important; animation: none !important; } }
body {
  margin: 0; background: var(--bg); color: var(--text);
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 16px; line-height: 1.7;
}
a { color: var(--accent); text-underline-offset: 2px; }
a:hover { color: var(--accent-strong); }
:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; border-radius: 4px; }
.skip { position: absolute; left: -999px; top: 0; background: var(--accent); color: var(--on-accent); padding: .6rem 1rem; z-index: 100; }
.skip:focus { left: .5rem; top: .5rem; }

/* Barra superior */
.topbar {
  position: sticky; top: 0; z-index: 50; height: 56px; display: flex; align-items: center; gap: .75rem;
  padding: 0 1rem; background: var(--surface); border-bottom: 1px solid var(--border);
}
.brand { font-weight: 700; color: var(--heading); text-decoration: none; display: flex; align-items: center; gap: .5rem; margin-right: auto; }
.brand-mark { width: 28px; height: 28px; border-radius: 8px; background: linear-gradient(135deg, var(--accent), var(--cyan)); display: inline-flex; align-items: center; justify-content: center; color: var(--on-accent); font-size: 15px; }
.btn-icon, .seg button, .btn, .copy-btn, .tab, .expand-all button {
  font: inherit; cursor: pointer; border: 1px solid var(--border); background: var(--surface); color: var(--text);
  border-radius: 10px; min-height: 40px; padding: 0 .9rem; transition: background .15s, border-color .15s;
}
.btn-icon:hover, .seg button:hover, .copy-btn:hover, .tab:hover, .expand-all button:hover { background: var(--surface-2); }
.seg { display: inline-flex; border-radius: 10px; overflow: hidden; border: 1px solid var(--border); }
.seg button { border: 0; border-radius: 0; font-weight: 600; font-size: .85rem; min-width: 44px; }
.seg button[aria-pressed="true"] { background: var(--accent); color: var(--on-accent); }
#menu-btn { display: none; }

/* Estructura */
.layout { display: grid; grid-template-columns: 290px minmax(0, 1fr); max-width: 1320px; margin: 0 auto; }
.sidebar {
  position: sticky; top: 56px; align-self: start; height: calc(100vh - 56px); overflow-y: auto; padding: 1.25rem 1rem 2rem 1.25rem;
  border-right: 1px solid var(--border);
}
.side-group { margin-bottom: 1.25rem; }
.side-title { font-size: .72rem; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); font-weight: 700; margin: 0 0 .4rem .5rem; }
.side-nav a {
  display: block; padding: .4rem .6rem; border-radius: 8px; color: var(--text); text-decoration: none; font-size: .9rem;
  border-left: 3px solid transparent; line-height: 1.35;
}
.side-nav a:hover { background: var(--surface-2); }
.side-nav a.active { background: var(--accent-soft); color: var(--accent-strong); border-left-color: var(--accent); font-weight: 600; }
.side-nav[hidden] { display: none; }
main { padding: 1.5rem clamp(1rem, 4vw, 3rem) 5rem; min-width: 0; max-width: 960px; }

.lang-content { display: none; }
.lang-content.visible { display: block; }

/* Hero */
.hero {
  background: linear-gradient(135deg, var(--hero-from), var(--hero-via) 55%, var(--hero-to));
  border: 1px solid var(--border); border-radius: 20px; padding: clamp(1.5rem, 4vw, 2.75rem); margin-bottom: 2rem; box-shadow: var(--shadow);
}
.hero h1 { margin: 0 0 .5rem; font-size: clamp(1.7rem, 4.5vw, 2.5rem); line-height: 1.15; color: var(--heading); letter-spacing: -.02em; }
.hero p { margin: 0 0 1.25rem; font-size: 1.05rem; color: var(--muted); max-width: 60ch; }
.hero-actions { display: flex; flex-wrap: wrap; gap: .75rem; }
.btn { display: inline-flex; align-items: center; justify-content: center; text-decoration: none; font-weight: 600; min-height: 46px; padding: 0 1.2rem; }
.btn-primary { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
.btn-primary:hover { background: var(--accent-strong); color: var(--on-accent); }
.btn-cyan { background: var(--cyan-soft); color: var(--cyan); border-color: var(--cyan); }
.btn-cyan:hover { background: var(--cyan-soft); filter: brightness(.96); color: var(--cyan); }
.hero-meta { margin-top: 1.1rem; font-size: .85rem; color: var(--muted); display: flex; gap: 1rem; flex-wrap: wrap; }

/* Secciones */
section { margin: 0 0 3rem; }
.chapter { margin: 3rem 0 1.25rem; padding-top: 1rem; border-top: 2px solid var(--border); }
.chapter h2 { margin: 0; font-size: 1.05rem; text-transform: uppercase; letter-spacing: .08em; color: var(--cyan); }
h2 { font-size: 1.55rem; line-height: 1.25; color: var(--heading); margin: 0 0 .5rem; letter-spacing: -.01em; }
h3 { font-size: 1.1rem; color: var(--heading); margin: 1.6rem 0 .5rem; }
p { margin: .6rem 0; }
.purpose { font-size: 1.02rem; color: var(--muted); border-left: 4px solid var(--cyan); padding-left: .9rem; margin: .4rem 0 1.1rem; }
ul, ol { padding-left: 1.4rem; margin: .5rem 0; }
li { margin: .3rem 0; }
code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .86em; background: var(--code-bg);
  border: 1px solid var(--code-border); border-radius: 6px; padding: .08rem .38rem; color: var(--code-text); word-break: break-word;
}
pre {
  background: var(--code-bg); border: 1px solid var(--code-border); border-radius: 12px; padding: 1rem 1.15rem; overflow-x: auto;
  margin: .75rem 0; -webkit-overflow-scrolling: touch;
}
pre code { background: none; border: 0; padding: 0; word-break: normal; font-size: .85rem; line-height: 1.65; white-space: pre; }

/* Pasos */
.steps { list-style: none; counter-reset: step; padding: 0; margin: 1rem 0; }
.steps > li { counter-increment: step; position: relative; padding: 0 0 1.25rem 3.4rem; margin: 0; }
.steps > li::before {
  content: counter(step); position: absolute; left: 0; top: 0; width: 2.4rem; height: 2.4rem; border-radius: 50%;
  background: var(--accent); color: var(--on-accent); font-weight: 700; display: flex; align-items: center; justify-content: center;
}
.steps > li::after { content: ""; position: absolute; left: 1.15rem; top: 2.6rem; bottom: .2rem; width: 2px; background: var(--border); }
.steps > li:last-child::after { display: none; }
.steps h3 { margin: 0 0 .25rem; font-size: 1.05rem; }

/* Callouts */
.callout { border-left: 5px solid; border-radius: 10px; padding: .85rem 1.1rem; margin: 1rem 0; }
.callout > strong:first-child { display: block; margin-bottom: .15rem; font-size: .8rem; text-transform: uppercase; letter-spacing: .07em; }
.callout p { margin: .3rem 0; }
.callout.important { background: var(--c-important-bg); border-color: var(--c-important-bd); color: var(--c-important-fg); }
.callout.security  { background: var(--c-security-bg);  border-color: var(--c-security-bd);  color: var(--c-security-fg); }
.callout.tip       { background: var(--c-tip-bg);       border-color: var(--c-tip-bd);       color: var(--c-tip-fg); }
.callout.info      { background: var(--c-info-bg);      border-color: var(--c-info-bd);      color: var(--c-info-fg); }
.callout code { color: inherit; background: rgba(127, 127, 127, .15); border-color: rgba(127, 127, 127, .3); }
.note { background: var(--c-info-bg); color: var(--c-info-fg); border-left: 4px solid var(--c-info-bd); border-radius: 8px; padding: .7rem 1rem; margin: .75rem 0; }

/* Tablas */
.table-wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; margin: .75rem 0; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); }
table { width: 100%; border-collapse: collapse; font-size: .9rem; min-width: 460px; }
th { text-align: left; background: var(--surface-2); color: var(--heading); font-size: .75rem; text-transform: uppercase; letter-spacing: .05em; padding: .65rem .8rem; border-bottom: 1px solid var(--border); white-space: nowrap; }
td { padding: .65rem .8rem; border-bottom: 1px solid var(--border); vertical-align: top; color: var(--text); }
tr:last-child td { border-bottom: 0; }
.badge { display: inline-block; font-size: .7rem; font-weight: 700; padding: .12rem .5rem; border-radius: 999px; white-space: nowrap; }
.badge.req { background: var(--req-bg); color: var(--req-fg); }
.badge.opt { background: var(--opt-bg); color: var(--opt-fg); }
.badge.ok  { background: var(--c-tip-bg); color: var(--c-tip-fg); }
.badge.no  { background: var(--c-security-bg); color: var(--c-security-fg); }

/* Tarjetas de endpoint */
details.endpoint { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; margin: .85rem 0; box-shadow: var(--shadow); }
details.endpoint > summary {
  list-style: none; cursor: pointer; display: flex; align-items: center; flex-wrap: wrap; gap: .5rem; padding: .8rem 1rem; min-height: 48px; border-radius: 14px;
}
details.endpoint > summary::-webkit-details-marker { display: none; }
details.endpoint > summary::after { content: "+"; margin-left: .25rem; font-weight: 700; color: var(--muted); font-size: 1.2rem; line-height: 1; order: 9; }
details.endpoint[open] > summary::after { content: "\\2212"; }
details.endpoint > summary:hover { background: var(--surface-2); }
.endpoint-body { padding: .1rem 1.1rem 1rem; border-top: 1px solid var(--border); }
.endpoint-body p { font-size: .95rem; }
.method { display: inline-block; font-family: ui-monospace, Consolas, monospace; font-weight: 800; font-size: .74rem; padding: .22rem .6rem; border-radius: 999px; letter-spacing: .03em; }
.get { background: var(--get-bg); color: var(--get-fg); }
.post { background: var(--post-bg); color: var(--post-fg); }
.patch { background: var(--patch-bg); color: var(--patch-fg); }
.delete { background: var(--delete-bg); color: var(--delete-fg); }
.path { font-family: ui-monospace, Consolas, monospace; font-size: .9rem; color: var(--heading); word-break: break-all; font-weight: 600; }
.auth-badge { margin-left: auto; font-size: .72rem; padding: .15rem .6rem; border-radius: 999px; border: 1px solid var(--border); color: var(--muted); white-space: nowrap; }
.auth-badge.required { border-color: var(--accent); color: var(--accent-strong); }
.auth-badge.admin { border-color: var(--patch-fg); color: var(--patch-fg); }
.expand-all { display: flex; gap: .5rem; margin: .5rem 0 1rem; }
.expand-all button { min-height: 36px; font-size: .85rem; }

.role-pill { display: inline-block; font-size: .72rem; padding: .1rem .55rem; border-radius: 999px; font-family: ui-monospace, Consolas, monospace; font-weight: 700; margin-right: .25rem; }
.role-client { background: var(--get-bg); color: var(--get-fg); }
.role-agent { background: var(--post-bg); color: var(--post-fg); }
.role-admin { background: var(--patch-bg); color: var(--patch-fg); }

/* Bloques de codigo con pestanas */
.codeblock { border: 1px solid var(--code-border); border-radius: 14px; overflow: hidden; margin: 1rem 0; background: var(--code-bg); }
.tablist { display: flex; align-items: center; gap: .25rem; flex-wrap: wrap; }
.codeblock-bar { display: flex; align-items: center; gap: .25rem; padding: .4rem .5rem; background: var(--surface-2); border-bottom: 1px solid var(--code-border); flex-wrap: wrap; }
.tab { border: 0; background: transparent; min-height: 36px; font-size: .85rem; font-weight: 600; color: var(--muted); border-radius: 8px; }
.tab[aria-selected="true"] { background: var(--surface); color: var(--accent-strong); box-shadow: var(--shadow); }
.copy-btn { margin-left: auto; min-height: 36px; font-size: .82rem; font-weight: 600; }
.copy-btn.done { background: var(--c-tip-bg); color: var(--c-tip-fg); border-color: var(--c-tip-bd); }
.codeblock pre { margin: 0; border: 0; border-radius: 0; background: transparent; }
.codeblock [role="tabpanel"][hidden] { display: none; }
.codeblock.single .codeblock-bar .title { font-size: .8rem; font-weight: 700; color: var(--muted); padding: 0 .5rem; }

/* Diagrama */
.diagram { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: .75rem; margin: 1rem 0; overflow-x: auto; }
.diagram svg { display: block; width: 100%; min-width: 640px; height: auto; font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; }
.d-box { fill: var(--svg-box); stroke: var(--svg-line); stroke-width: 1.5; }
.d-box.hl { stroke: var(--svg-accent); stroke-width: 2.5; }
.d-line { stroke: var(--svg-line); stroke-width: 2; fill: none; }
.d-line.hl { stroke: var(--svg-accent); }
.d-arrow { fill: var(--svg-line); }
.d-arrow.hl { fill: var(--svg-accent); }
.d-text { fill: var(--svg-text); font-size: 14px; }
.d-title { fill: var(--svg-text); font-size: 15px; font-weight: 700; }
.d-num { fill: var(--svg-accent); font-weight: 800; font-size: 14px; }
.d-circle { fill: var(--svg-accent); }
.d-circle-text { fill: var(--on-accent); font-size: 13px; font-weight: 800; }
.d-no { fill: var(--c-security-bd); font-size: 13px; font-weight: 700; }

.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 1rem; margin: 1rem 0; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 1rem 1.15rem; box-shadow: var(--shadow); }
.card h3 { margin-top: 0; }
.card.pub { border-top: 4px solid var(--c-important-bd); }
.card.srv { border-top: 4px solid var(--c-tip-bd); }
dl.glossary { margin: 1rem 0; }
dl.glossary dt { font-weight: 700; color: var(--heading); margin-top: 1rem; }
dl.glossary dd { margin: .2rem 0 0; color: var(--text); }
.foot { margin-top: 4rem; padding-top: 1.25rem; border-top: 1px solid var(--border); color: var(--muted); font-size: .85rem; }

@media (max-width: 900px) {
  .layout { grid-template-columns: minmax(0, 1fr); }
  #menu-btn { display: inline-flex; align-items: center; }
  .sidebar {
    display: none; position: fixed; top: 56px; left: 0; right: 0; bottom: 0; height: auto; z-index: 40;
    background: var(--surface); border-right: 0; padding: 1rem;
  }
  .sidebar.open { display: block; }
  main { padding-top: 1rem; }
}
@media (max-width: 480px) {
  body { font-size: 15.5px; }
  .brand span.brand-name { display: none; }
  .steps > li { padding-left: 3rem; }
  details.endpoint > summary { padding: .7rem .8rem; }
  .auth-badge { margin-left: 0; }
  th, td { padding: .5rem .6rem; font-size: .82rem; }
}
"""

# Comportamiento: idioma, tema, menu movil, resaltado de la seccion activa, pestanas de codigo, copiar y plegar todo
JS = r"""
(function () {
  'use strict';
  var root = document.documentElement;
  function save(key, value) { try { localStorage.setItem(key, value); } catch (e) {} }
  function read(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function all(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }

  /* Tema */
  var themeBtn = document.getElementById('theme-btn');
  function paintTheme() {
    var dark = root.getAttribute('data-theme') === 'dark';
    themeBtn.setAttribute('aria-pressed', dark ? 'true' : 'false');
    all('[data-theme-label]', themeBtn).forEach(function (el) { el.hidden = el.getAttribute('data-theme-label') !== (dark ? 'dark' : 'light'); });
  }
  themeBtn.addEventListener('click', function () {
    var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    save('suportum-guide-theme', next);
    paintTheme();
  });
  paintTheme();

  /* Idioma */
  var langButtons = all('[data-set-lang]');
  var spy = null;
  function setLang(lang, remember) {
    if (lang !== 'en' && lang !== 'es') { lang = 'en'; }
    all('.lang-content').forEach(function (el) { el.classList.toggle('visible', el.id === 'lang-' + lang); });
    all('.side-nav').forEach(function (el) { el.hidden = el.getAttribute('data-lang') !== lang; });
    langButtons.forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-set-lang') === lang ? 'true' : 'false'); });
    root.lang = lang;
    document.title = lang === 'es' ? 'Suportum: guía de la API y de pagos' : 'Suportum: API and payments guide';
    if (remember) { save('suportum-guide-lang', lang); }
    watchSections();
  }
  langButtons.forEach(function (b) { b.addEventListener('click', function () { setLang(b.getAttribute('data-set-lang'), true); }); });
  var saved = read('suportum-guide-lang');
  var initial = saved === 'es' || saved === 'en' ? saved : ((navigator.language || 'en').toLowerCase().indexOf('es') === 0 ? 'es' : 'en');

  /* Menu movil */
  var side = document.getElementById('sidebar');
  var menuBtn = document.getElementById('menu-btn');
  function closeMenu() { side.classList.remove('open'); menuBtn.setAttribute('aria-expanded', 'false'); }
  menuBtn.addEventListener('click', function () {
    var open = side.classList.toggle('open');
    menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  all('.side-nav a').forEach(function (a) { a.addEventListener('click', closeMenu); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeMenu(); } });

  /* Resaltado de la seccion activa */
  function watchSections() {
    if (spy) { spy.disconnect(); }
    var lang = root.lang;
    var links = {};
    all('.side-nav[data-lang="' + lang + '"] a').forEach(function (a) { links[a.getAttribute('href').slice(1)] = a; });
    if (!('IntersectionObserver' in window)) { return; }
    var visible = {};
    spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { visible[en.target.id] = en.isIntersecting ? en.boundingClientRect.top : null; });
      var best = null;
      Object.keys(visible).forEach(function (id) {
        if (visible[id] === null) { return; }
        if (best === null || visible[id] < visible[best]) { best = id; }
      });
      if (best && links[best]) {
        Object.keys(links).forEach(function (id) { links[id].classList.toggle('active', id === best); });
      }
    }, { rootMargin: '-72px 0px -65% 0px', threshold: 0 });
    Object.keys(links).forEach(function (id) { var el = document.getElementById(id); if (el) { spy.observe(el); } });
  }

  /* Pestanas de codigo: el lenguaje elegido se recuerda y se aplica a todos los bloques */
  var tabLang = read('suportum-guide-code') || 'curl';
  function applyTab(block, use) {
    all('[role="tab"]', block).forEach(function (t) {
      var on = t.getAttribute('data-code') === use;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
    });
    all('[role="tabpanel"]', block).forEach(function (p) { p.hidden = p.getAttribute('data-code') !== use; });
  }
  function selectTab(lang) {
    tabLang = lang;
    all('.codeblock').forEach(function (block) {
      if (block.hasAttribute('data-solo')) { return; }
      var tabs = all('[role="tab"]', block);
      if (!tabs.length) { return; }
      var has = tabs.some(function (t) { return t.getAttribute('data-code') === lang; });
      applyTab(block, has ? lang : tabs[0].getAttribute('data-code'));
    });
  }
  all('.codeblock [role="tab"]').forEach(function (tab) {
    tab.addEventListener('click', function () {
      var l = tab.getAttribute('data-code');
      var block = tab.closest('.codeblock');
      /* Un bloque "solo" (bash o PowerShell) elige por su cuenta y no cambia los demas */
      if (block && block.hasAttribute('data-solo')) { applyTab(block, l); return; }
      save('suportum-guide-code', l); selectTab(l);
    });
    tab.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') { return; }
      var tabs = all('[role="tab"]', tab.parentNode);
      var i = tabs.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : -1);
      var next = tabs[(i + tabs.length) % tabs.length];
      next.focus(); next.click(); e.preventDefault();
    });
  });
  selectTab(tabLang);

  /* Copiar */
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
    return ok;
  }
  all('.copy-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var block = btn.closest('.codeblock');
      var panels = all('[role="tabpanel"]', block);
      var panel = panels.length ? panels.filter(function (p) { return !p.hidden; })[0] : block.querySelector('pre');
      var text = panel ? panel.textContent : '';
      var label = btn.getAttribute('data-label');
      function done(ok) {
        btn.textContent = ok ? btn.getAttribute('data-copied') : btn.getAttribute('data-failed');
        btn.classList.toggle('done', ok);
        setTimeout(function () { btn.textContent = label; btn.classList.remove('done'); }, 1800);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(fallbackCopy(text)); });
      } else { done(fallbackCopy(text)); }
    });
  });

  /* Plegar y desplegar todos los endpoints */
  all('[data-expand]').forEach(function (b) {
    b.addEventListener('click', function () {
      var open = b.getAttribute('data-expand') === 'open';
      all('details.endpoint', b.closest('section')).forEach(function (d) { d.open = open; });
    });
  });

  /* Un enlace a un endpoint plegado lo abre */
  function openHash() {
    var id = decodeURIComponent((location.hash || '').slice(1));
    if (!id) { return; }
    var el = document.getElementById(id);
    var d = el && el.closest ? el.closest('details') : null;
    if (d) { d.open = true; }
    var lang = id.indexOf('es-') === 0 ? 'es' : (id.indexOf('en-') === 0 ? 'en' : null);
    if (lang && root.lang !== lang) { setLang(lang, false); if (el) { el.scrollIntoView(); } }
  }
  window.addEventListener('hashchange', openHash);

  setLang(initial, false);
  openHash();
})();
"""
