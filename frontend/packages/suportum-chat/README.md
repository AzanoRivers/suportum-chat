# suportum-chat

[English](#suportum-chat) | [Español](#suportum-chat-español)

Real-time support widget for web applications built with React, Socket.IO and Zustand. Connects to a [Suportum](https://chat.azanolabs.com) backend and renders a floating chat panel with role-based views for clients, agents and admins.

**Features:**
- Real-time messaging via WebSocket (Socket.IO)
- Role-based UI: `client`, `agent`, `admin`
- Ticket management and order tracking
- Direct chat between agents and clients
- Minimizable floating widget with animations
- 10 built-in themes, with a default chosen by the project admin and a personal choice for each user
- English and Spanish UI, auto-detected from the visitor's browser
- Optional custom logo per project
- Mobile-friendly (iOS Safari safe)
- Isolated: renders in a Shadow DOM with its own CSS, no Tailwind or host CSS needed (see Known limits)

---

## Installation

```bash
pnpm add suportum-chat
# or
npm install suportum-chat
```

React and React DOM 19 or newer (`^19.0.0`) are required as peer dependencies. React 18 is not supported:

```bash
pnpm add react react-dom
```

---

## Usage

```tsx
import { SuportumChat } from 'suportum-chat'

export default function App() {
  return (
    <>
      {/* rest of your app */}
      <SuportumChat
        apiUrl="https://chat.azanolabs.com"
        apiKey="your-api-key"
      />
    </>
  )
}
```

The widget mounts a floating button fixed to the screen. When clicked it opens a full panel that connects to the Suportum backend via WebSocket. Users can log in or register directly inside the widget. The UI adapts based on the authenticated user's role.

---

## Props

| Prop | Type | Default | Required | Description |
|------|------|---------|----------|-------------|
| `apiUrl` | `string` | - | Yes | Base URL of your Suportum backend (e.g. `https://chat.azanolabs.com`) |
| `apiKey` | `string` | - | Yes | Project API key from the Suportum dashboard |
| `position` | `'bottom-right' \| 'bottom-left' \| 'top-right' \| 'top-left'` | `'bottom-right'` | No | Screen corner of the floating button. The default position the admin saves in Settings (Style, "Default Chat Button Position") takes precedence over this prop, and each user can pick their own corner on their device (saved only under `suportum:position`, off with `persist={false}`), which takes precedence over both. Order: the user's own choice on this device, then the project position, then this prop, then `bottom-right`. The minimized bar and, on desktop, the open chat window follow the same corner (on mobile the window fills the screen) |
| `theme` | `'crew-dragon' \| 'light-clean' \| 'dark' \| 'cyber-soft' \| 'dusk' \| 'matrix' \| 'cyber-human' \| 'stranger-things' \| 'light' \| 'le-art'` (`'dark-dragon'` is a deprecated alias of `'crew-dragon'`) | `'crew-dragon'` | No | Visual theme, the lowest layer: the project theme and each user's own theme take precedence over it. See [Themes](#themes) |
| `locale` | `'en' \| 'es' \| 'auto'` | `'auto'` | No | `'en'`/`'es'` force that language. `'auto'` (or omitting the prop) detects the visitor's browser language, falling back to English if it's not Spanish. Manual language switches from the widget's own EN/ES toggle are remembered in `localStorage` (key `suportum:locale`) across reloads, unless `persist={false}` |
| `buttonLabel` | `string` | `'Chat - Suportum'` | No | Label of the floating button. The label the admin saves in Settings (Style, "Chat Button Label") takes precedence over this prop. Order: project label, then this prop, then the default `Chat - Suportum`. Leaving the admin field empty falls back to the prop or the default |
| `userToken` | `string` | - | No | Pre-load an existing JWT to skip the login screen |
| `persist` | `boolean` | `true` | No | When `true` the widget remembers theme, language and list page size in the page's `localStorage`, using only its own `suportum:*` keys (`suportum:theme`, `suportum:locale`, `suportum:pageSize`, `suportum:sound`, `suportum:position`, `suportum:button-style`, see [Storage](#storage-and-the-persist-prop)). When `false` it never reads or writes the page's storage. Tokens are never stored: the access token lives in memory and the refresh token in an httpOnly cookie |
| `onSetupComplete` | `(apiKey: string) => void` | - | No | Callback fired after first-time project setup is completed |
| `onProjectReset` | `() => void` | - | No | Callback fired when there's no `apiKey` to work with. Use it to clear any key your app may have stored (e.g. in `localStorage`), so the next load starts clean |

---

## Who controls what

Several options can be set in three places: your page (a prop), the project admin (Settings, saved on the server and sent to every visitor by the public `GET /api/v1/setup/branding?api_key=...`) and each person. When more than one is set, the first one in the list wins. An empty value, an invalid one or one that is not text counts as "not set". The values the admin can save, with their limits and error codes, are in the "Project settings" section of `/guide` on your backend.

| Option | Order, highest first | Prop |
|---|---|---|
| Theme | the person's own theme (saved in their account), the project theme, the `theme` prop, `crew-dragon` | `theme` |
| Button corner | the person's own corner on this device (`suportum:position`), the project corner, the `position` prop, `bottom-right` | `position` |
| Button style | the person's own style on this device (`suportum:button-style`), the project style, `beacon` | none |
| Button label | the project label, the `buttonLabel` prop, the default text `Chat - Suportum` | `buttonLabel` |
| Home title | the project text for the active language, the default title | none |
| Role names | the project name for the active language, the default name | none |
| Interface language | the `locale` prop when it is `en` or `es`, the person's own choice on this device (`suportum:locale`), the browser language, `en` | `locale` |
| Logo and maintenance mode | the project only | none |

The project language setting (`settings.language`) is not applied to visitors. Where "this device" appears, the choice lives in the page's `localStorage` and only exists with `persist` on. Source of each rule: `src/lib/themes.ts` (`resolveTheme`), `buttonPosition.ts`, `buttonStyles.ts`, `buttonLabel.ts`, `homeTitle.ts` and `src/i18n/index.tsx`.

---

## Themes

| Id | Name | Description |
|----|------|-------------|
| `crew-dragon` | Crew Dragon | Deep blue with a cyan accent. The default. Formerly `dark-dragon` |
| `light-clean` | Light Clean | Light background with a medium blue accent |
| `dark` | Dark | Neutral dark with an indigo accent. From CartumCMS |
| `cyber-soft` | Cyber Soft | Soft night blue with a lavender accent. From CartumCMS |
| `dusk` | Dusk | Twilight blue with a lavender accent. From CartumCMS |
| `matrix` | Matrix | Black with phosphor greens. From CartumCMS |
| `cyber-human` | Cyber Human | Deep violet with a magenta accent. From CartumCMS |
| `stranger-things` | Stranger Things | Violet night with a red-orange accent. From CartumCMS |
| `light` | Light | Neutral light with an indigo accent. From CartumCMS |
| `le-art` | Le'Art | Light lilac with a violet accent. From CartumCMS |

- **Which theme is applied** (highest first): 1) the user's own theme, saved in their account and read when they sign in; 2) the project theme (global), set by the admin in Settings, Appearance, Global, and served by the backend; 3) the `theme` prop; 4) `crew-dragon`. **Behavior change:** the `theme` prop used to win over the saved choice. Now the project theme and the user's own theme win over the prop, like the button label, position and home title. Invalid or empty values count as "not set".
- **Your own theme (any role):** choosing a theme in Settings, Appearance saves it to the account (`PATCH /api/v1/auth/me/preferences`), so it looks the same on every device. "Use the project default" removes it. `suportum:theme` is only a local copy of it, so the theme is painted without waiting for the network (also on the sign-in screen). It is written when the user changes the theme or when the account preference is loaded, it is deleted when the account has none, and it is never written with `persist={false}`.
- **Project theme (admin only):** in Settings, Appearance the admin sees a **Personal | Global** switch (it starts on Personal). Global edits the project theme as a form draft; on Save a warning asks for confirmation ("Apply to Everyone") and only then is `settings.theme` sent. Saving the global theme never changes anyone's own theme, not even the admin's. The theme card with the verified badge is the default for the current user: the project theme, or the `theme` prop, or `crew-dragon`.
- **Deprecated alias:** `dark-dragon` is the old id of Crew Dragon. It is still accepted in the `theme` prop, in a value stored in `localStorage` and in a project's `settings.theme`, and it is always read as `crew-dragon`. The widget only ever writes the new id. Unknown values fall back to `crew-dragon`.
- The theme lives in the widget's own Shadow DOM: page CSS cannot restyle it.

### Adding a theme (contributors)

1. Copy `src/styles/themes/crew-dragon.css` to `src/styles/themes/<id>.css`, change the selector to `.theme-<id>` and the values. Keep the same set of tokens: `tests/themeTokens.test.mts` fails if a theme declares more or fewer. Declare derived tokens (`--arg-command: var(--color-accent)`) in the same block as their sources, because a `var()` resolves where it is declared.
2. Add `@import './themes/<id>.css';` to `src/styles/globals.css`.
3. Add the entry to `src/lib/themes.ts` (`id`, `labelKey`, `colorScheme`, `preview`, `noteSurface`) and the id to `THEME_IDS` and the `ThemeId` type.
4. Add the label `settings.themes.<id>` to `src/i18n/en.ts` and `src/i18n/es.ts`.

Components never hardcode colors: `tests/colorLiterals.test.mts` rejects any hex, `rgb()`, `rgba()` or `hsl()` literal in `src/styles/**` outside `tokens.css` and `themes/*` (translucent colors are written `rgba(var(--rgb-veil), 0.12)`). `node scripts/theme-equivalence.mjs --baseline <css>` proves that a token refactor leaves a theme's compiled CSS identical.

---

## Framework examples

### Astro

Wrap in a React component and use `client:load` so the widget hydrates in the browser (required for Socket.IO and Zustand).

```tsx
// src/components/SupportWidget.tsx
import { SuportumChat } from 'suportum-chat'

export default function SupportWidget() {
  return (
    <SuportumChat
      apiUrl="https://chat.azanolabs.com"
      apiKey="your-api-key"
    />
  )
}
```

```astro
---
// src/pages/index.astro
import SupportWidget from '../components/SupportWidget.tsx'
---

<SupportWidget client:load />
```

### Next.js (App Router)

Mark the component as a Client Component because the widget uses browser-only APIs.

```tsx
// app/components/SupportWidget.tsx
'use client'

import { SuportumChat } from 'suportum-chat'

export default function SupportWidget() {
  return (
    <SuportumChat
      apiUrl="https://chat.azanolabs.com"
      apiKey="your-api-key"
    />
  )
}
```

```tsx
// app/layout.tsx
import SupportWidget from './components/SupportWidget'

export default function RootLayout({ children }) {
  return (
    <html>
      <body>
        {children}
        <SupportWidget />
      </body>
    </html>
  )
}
```

### Vite + React

```tsx
// src/App.tsx
import { SuportumChat } from 'suportum-chat'

export default function App() {
  return (
    <>
      <YourApp />
      <SuportumChat
        apiUrl="https://chat.azanolabs.com"
        apiKey="your-api-key"
        theme="light-clean"
        locale="es"
        position="bottom-left"
      />
    </>
  )
}
```

---

## Browser support

The widget needs Shadow DOM, CSS cascade layers (`@layer`), `color-mix()` and the `:host` selector (all current evergreen browsers).

The browser's **top layer** (Popover API) is used when available: Chrome and Edge 114+, Firefox 125+, Safari 17+. Without it (older browsers, or if `showPopover()` fails) the widget keeps working and falls back to `z-index: 2147483647`. In that case an ancestor with `transform`, `filter`, `contain`, `will-change`, `perspective` or its own stacking context can move, clip or cover it, so mount `<SuportumChat />` directly under `<body>` (or under a node without those properties).

Automated checks run in Chrome only. Safari, iOS Safari and Firefox are not verified yet, see [Known limits](#known-limits).

---

## Isolation (Shadow DOM)

The widget mounts inside a Shadow DOM (`mode: 'open'`) hosted by a single `<suportum-chat-host>` element, and ships its own CSS inside that shadow root. It does not need anything from your page and it does not touch it:

- **No Tailwind, no CSS from the host required.** It works the same on a page with Tailwind, Bootstrap, plain CSS or no CSS at all. Nothing is added to `document.head` and there is no stylesheet to import.
- **Host CSS does not change how it looks.** Verified in Chrome against a hostile test page: global resets (`* { all: unset !important }`), `button { display: none !important }`, `html { font-size: 62.5% }`, `html { zoom: 1.5 }`, `direction: rtl`, class names like `.btn` or `.modal`, `:focus` rules, host CSS variables, `@keyframes` and `@font-face` with the same names, and a global `::backdrop` rule. The widget's computed styles and geometry are identical to those on a page with no CSS. Its own styles do not leak out.
- **Host JavaScript does not break it.** A page-level handler (bubble phase on `document`, `window` or an ancestor) that cancels keys, steals focus or blocks scrolling does not reach what happens inside the widget: the host element stops keyboard, text input, clipboard, pointer, click, wheel, touch and focus events before they leave the widget. Typing, pasting, selecting text and scrolling inside the widget work as on a clean page, and your site shortcuts (for example `/` to search) do not fire while the user types in the widget. A handler registered in the **capture** phase on `window` or `document` runs before the widget and cannot be neutralized, see [Known limits](#known-limits).
- **Behavior is isolated too.** It does not use `history.pushState`, `popstate`, `document.title`, body classes or scroll locking, and it only stores its own `suportum:*` keys in `localStorage` (see below). Its own listeners on `window` and `document` are removed when it unmounts.
- **Top layer.** In browsers with the Popover API the host element is promoted to the browser's top layer (`popover="manual"`, no light dismiss, no Escape handling, no automatic focus). A page `::backdrop` rule does not tint or blur your page (the widget neutralizes the backdrop of its own host; verified by sampling pixels). The widget re-asserts its position each time the user opens it. Side effects: `document.querySelector(':popover-open')` on your page also matches the widget host, and a `<dialog>.showModal()` or popover that your site opens after the widget is above it.
- **Fonts.** The widget never names a concrete font family (no `Inter`, `Roboto`, `Arial`...), only generic keywords: `system-ui, ui-sans-serif, sans-serif` for text and `monospace` for code. Fonts declared with `@font-face` in your page are visible inside a shadow root and would replace a named family. It uses the visitor's system UI font.
- **SSR and React StrictMode safe.** On the server it renders only an empty `<suportum-chat-host>`; the shadow root and its contents are created in the browser after mount.
- **Sizes are in `px`.** The widget does not scale with `html { font-size }` or the browser's base font size preference.

No API changes: the props of `SuportumChat` and `persist` are the same. React context from your own providers around `<SuportumChat />` still reaches the widget (it is rendered through a portal). `ThemeProvider` and `I18nProvider`, if you render them outside `<SuportumChat />`, are plain context providers: their `theme-*` wrapper has no styles outside the widget.

---

## Storage and the `persist` prop

By default (`persist={true}`) the widget remembers its preferences in the page's `localStorage`, always with its own `suportum:` prefix:

| Key | Content |
|-----|---------|
| `suportum:theme` | Local copy of the user's own theme (the account is the source of truth): one of the ten theme ids (`crew-dragon`, `light-clean`, `dark`, `cyber-soft`, `dusk`, `matrix`, `cyber-human`, `stranger-things`, `light`, `le-art`), written when the user changes the theme or the account preference loads, and deleted when the account has none (a stored `dark-dragon` is still read as `crew-dragon`) |
| `suportum:locale` | `en` or `es`, written when the user changes the language |
| `suportum:pageSize` | list page size per device |
| `suportum:sound` | whether the message alert sound is on or off, written when the user toggles it in their settings |
| `suportum:position` | corner of the chat button chosen by the user on this device, written only when the user changes it (removed by "Use the project default") |
| `suportum:button-style` | style of the chat button (`beacon`, `dot`, `outline`, `pill`, `neon`, `glass`, `hex`, `radar` or `bubble`) chosen by the user on this device, written only when the user changes it (removed by "Use the project default") |

Keys from earlier versions (`suportum-theme`, `suportum-locale`) are migrated once to the new names and removed. With `persist={false}` the widget never reads or writes the page's storage. It never stores tokens: the access token lives in memory and the refresh token in an httpOnly cookie set by the backend. Two widgets on one page with different `persist` values: theme and language follow each widget's own `persist`, the shared page size preference follows the last one mounted.

---

## Network and CSP requirements

What follows is read from the code of this package (`src/`) and from the built `dist/index.mjs`. It has NOT been tested on a page with a real Content-Security-Policy, so treat the directives as derived, not verified.

| What the widget does | Where | CSP directive it needs |
|---|---|---|
| `fetch` to `<apiUrl>/api/v1/...` (login, session, branding, tickets, orders and the rest), with `credentials: 'include'` | the API origin (`apiUrl`) | `connect-src` with that origin |
| One Socket.IO WebSocket to `<apiUrl>/<apiKey>`, WebSocket transport only (no HTTP long polling) | the API origin | `connect-src` with the `wss:` form of that origin |
| Project logo and chat images, as `<img>` pointing at `<apiUrl>/uploads/...` | the API origin | `img-src` with that origin |
| Preview of the image you are about to send and of a logo you are uploading (`URL.createObjectURL`) | the page, from a `blob:` URL | `img-src blob:` |
| Download of an image: `fetch` of the image URL, then a `blob:` link. If that fails it opens the image in a new tab | the API origin | `connect-src` with that origin |
| Two sounds (message alert, Stranger Things theme), embedded in the bundle as `data:` URLs and played with `new Audio` | inside the bundle | `media-src data:` |
| The widget CSS, one `<style>` element inside the shadow root, without a nonce | inside the bundle | `style-src 'unsafe-inline'` (or the page cannot style the widget) |

- On page load, before the chat is opened, the widget asks the API for the public branding (`GET /api/v1/setup/branding?api_key=<apiKey>`, no cookies) and tries to restore a session with `POST /api/v1/auth/refresh` (with the refresh cookie).
- No `eval`, no `new Function`, no inline `<script>`, no external script, no worker, no `<iframe>`, no `innerHTML` and no `sendBeacon` in the built bundle. No web fonts (`font-src` is not needed): it only uses system font keywords. No third party requests.
- The footer has one link to `https://azanolabs.com` (`target="_blank"`, `rel="noopener noreferrer"`). It is only a link: nothing is requested until the visitor clicks it.
- `ShadowHost` sets a few styles on the host element through the CSSOM (`style.setProperty`), not through `style` attributes in markup. This is the one allowed inline style exception of the package.
- Refresh cookie: the API sets it as `HttpOnly; Secure; SameSite=None` with path `/api/v1/auth`. When your page and the API are on different sites it is a third party cookie: the API must be served over HTTPS, and a browser that blocks third party cookies cannot restore the session after a reload (the visitor logs in again). Not verified in Safari, iOS Safari or Firefox.
- CORS: the API answers with the request `Origin` reflected and credentials allowed. Which site may use a project is decided by the project (`enforce_domain` and the bound domain), not by CORS.

A starting point for a policy (derived, not tested), for a backend at `https://chat.azanolabs.com`:

```text
connect-src 'self' https://chat.azanolabs.com wss://chat.azanolabs.com;
img-src 'self' https://chat.azanolabs.com blob:;
media-src data:;
style-src 'self' 'unsafe-inline';
```

---

## Privacy

- **In the visitor's browser:** only the `suportum:*` keys in `localStorage` (see [Storage](#storage-and-the-persist-prop)), and none at all with `persist={false}`. Tokens are never stored: the access token lives in memory and the refresh token is an `HttpOnly` cookie of the API.
- **Sent to the API:** what the visitor types and does in the chat (messages, images, tickets, orders), their login data, and the public `apiKey` of the project. The page where the widget runs is identified by the browser `Origin` header, which the API checks against the domain bound to the project when `enforce_domain` is on.
- **Not sent anywhere else:** the widget has no analytics, no tracking and no third party request. It does not read your page content, cookies or storage. It does not touch your page history, title or body classes.

---

## Bundle weight

Measured on the built `dist/index.mjs` of this version (minified, tree-shaken):

| | Size |
|---|---|
| `dist/index.mjs` | 1,100,307 bytes (about 1.05 MiB), 331,655 bytes gzip (about 324 KiB) |
| of which the compiled CSS, as one string | about 327 KB, about 30 % |
| of which the two embedded sounds | about 194 KB, about 18 % |

`react`, `react-dom`, `socket.io-client`, `zustand` and `lucide-react` are NOT in that file: they are dependencies that your bundler adds (only the Lucide icons the widget imports end up in your build). The size above is the widget itself. Numbers change with every release: measure again with `pnpm build` and look at `dist/index.mjs`.

---

## Back button on Android

The widget no longer pushes history entries. On Android the system back button does not close the window mode of the widget anymore: it navigates your page like on any other site. The back arrow in the widget header still goes back inside the widget.

---

## Known limits

What the isolation does not cover (and why):

- **An ancestor with `display: none`** (or `content-visibility: hidden`) hides the host and everything inside it. If your site hides the node where the widget is mounted, the widget is not visible.
- **Site handlers in the capture phase** on `window` or `document` (`addEventListener(type, fn, true)`) run before any widget code. If they cancel keys, clicks or focus, typing and clicking in the widget break. This cannot be neutralized from inside the page.
- **`<dialog>.showModal()` or a popover opened by your site after the widget** sits above it in the top layer (a modal also makes the widget inert while open). Open it before mounting the widget, or let the user open the widget again (it re-asserts its position).
- **Browsers without the Popover API** fall back to `z-index`: see [Browser support](#browser-support).
- **Your own React tree.** The widget is rendered through a React portal, so React handlers on ancestors in YOUR tree (for example an `onKeyDown` on a wrapper `div` around `<SuportumChat />`) still receive its synthetic events through React's own bubbling. Mount the widget as a sibling of such wrappers.
- **`html { zoom }` changes after mount** are compensated when the window is resized or the widget is opened, not at the instant they happen (the browser gives no event for it).
- **Not verified:** Safari, iOS Safari and Firefox (the automated checks run in Chrome), and the virtual keyboard of iOS and Android (no device).
- **User preferences** such as the browser zoom, `prefers-reduced-motion` and `prefers-color-scheme` reach the widget by design, as they reach any page.

---

## Testing the isolation

The repository (not the npm package) ships automatic checks that prove the isolation in a real browser. They live in `apps/demo/isolation/` and run from the package folder:

Recommended publish gate (a few minutes): `pnpm typecheck && pnpm test:full && node scripts/audit-css.mjs && node scripts/isolation-run.mjs && pnpm smoke:consumer`. `pnpm smoke:consumer` packs the package with `pnpm pack`, installs the tarball in a separate minimal Vite + React consumer project (no alias to `src`, third-party packages linked from the monorepo because there is no network), renders the widget on a page with basic hostile CSS and a hostile keyboard handler, and checks in headless Chrome that the host has an open shadow root, the widget CSS is inside it (none in `document`), the login opens with a real click, the panel geometry and a button color equal those of the same page without hostile CSS, typing `a b/c` gives `a b/c`, and there are no console errors (about 10 seconds, it removes its temporary folder and links). The long checks below (`--live`, `--residue`, `--mutation-test`) were run once with their results recorded in the spec and are OPTIONAL: run them when you change the isolation.

```bash
pnpm test:full                              # builds the package and runs every unit test (without the build, the tests that need dist/ are skipped with a visible warning)
node scripts/audit-css.mjs                  # audits the compiled CSS (after pnpm build)
node scripts/isolation-run.mjs              # builds the demo to a temp folder, starts its own static server and headless Chrome
node scripts/isolation-run.mjs --dist ../../apps/demo/dist   # reuse an existing demo build
node scripts/isolation-run.mjs --base-url http://localhost:<high-port>   # against a server you already run (never your dev ports, such as 5173 or 8001)
node scripts/isolation-run.mjs --pages hostile --scenarios login --screenshots ./shots   # subsets and PNG captures
node scripts/isolation-run.mjs --residue    # also runs the documented residues, which must fail
node scripts/isolation-run.mjs --mutation-test   # empties the host CSS in a temp copy: the runner must fail
pnpm smoke:consumer                         # packs the package and uses it from a separate consumer project
```

It needs Chrome or Chromium (set `CHROME_PATH` if it is not in a standard location) and Node 22+. It opens four pages: `clean.html` (no host CSS, the reference), `hostile.html` (extreme CSS, CSS variables, a global `::backdrop` rule and hostile JavaScript handlers), `host-tailwind.html` (real Tailwind v4) and `host-plain.html` (plain site CSS), each with the scenarios `login`, `register`, `error`, `register-error` and `connection` and the dark and light themes, against a deterministic fake backend (no network). It first proves that each host really is active (a page whose CSS did not apply would otherwise pass vacuously), then compares a fingerprint of every node inside the widget (computed styles and geometry) against the clean page, checks that the widget does not change your page (history, storage, globals, head, focus, scroll, listeners), samples pixels for the `::backdrop`, and types, pastes, selects and scrolls inside the widget with real browser input while the hostile handlers are installed. It prints a PASS/FAIL table and exits with code 1 on any failure. You can also open any page by hand in the demo dev server (`/isolation/hostile.html?scenario=register&theme=light`) and read the on-page report. Details: `frontend/features/19-feature-style-isolation.md`.

### Testing the isolation with a logged-in session (live mode)

```powershell
node scripts/isolation-run.mjs --live                       # all roles x pages x themes plus the functional checks
node scripts/isolation-run.mjs --live --roles admin --pages hostile,clean --themes dark   # a subset
node scripts/isolation-run.mjs --live --no-functional       # only the style fingerprint walk
node scripts/isolation-run.mjs --live --no-walk --pages hostile,clean   # only the functional checks (ids `live-*`)
```

`--live` needs the backend virtualenv (`backend/.venv`). It seeds a **temporary** SQLite database with deterministic data (users of the three roles, General history, 45 tickets, orders, direct chats), starts a **real backend on a high free port** with explicit environment variables that override any `.env` (temporary `DATABASE_URL` and `UPLOAD_DIR`, test `SECRET_KEY`, email disabled), and drives Chrome with real CDP events (typing, clicks, keys, clipboard, wheel) through every app each role sees. It never reads `backend/.env`, never touches `backend/data` or `backend/uploads`, never uses port 8001 or 5173, and sends no email. Test accounts and passwords are generated on every run and deleted with the temporary folder. It exits with code 1 on any difference or failed check. The virtual keyboard check is reported as not measurable (`N/M`) and is not counted as PASS. Details: `frontend/features/19-feature-style-isolation.md`, section 11.

---
## How it works

1. The widget renders a floating button fixed to the screen corner.
2. On click, it opens a panel and establishes a WebSocket connection to `apiUrl/{apiKey}` using Socket.IO.
3. If `apiKey` isn't set at all, the widget shows a first-time setup wizard to create a project (name, admin account, and an optional logo: PNG/JPG/GIF/WebP, max 2MB, auto-resized to 512px). It returns a new `apiKey` via `onSetupComplete`.
4. If `apiKey` doesn't match any project on the backend, or belongs to a different domain than the one it was originally registered from, the widget shows an explanatory screen instead of the login form, it never fails silently.
5. Otherwise, the user logs in or registers inside the widget. The JWT is stored in memory (Zustand) and not persisted beyond the session.
6. The UI switches between three role-based views:
   - **Client**: general chat, tickets, orders, profile
   - **Agent**: general chat, direct messages, ticket queue, orders board, profile
   - **Admin**: all agent views plus user management and settings (including changing the project logo)
   - Admins can rename the three roles in **Settings > Roles**, with a name for each language (Spanish and English). Each language is independent: a language with no custom name uses its own default name, even if the other language has one.
7. Closing the widget disconnects the socket. Minimizing keeps the connection alive and shows a compact bar on desktop or the floating button on mobile.

---

## License

MIT

---

---

# suportum-chat (Español)

[English](#suportum-chat) | [Español](#suportum-chat-español)

Widget de soporte en tiempo real para aplicaciones web, construido con React, Socket.IO y Zustand. Se conecta a un backend [Suportum](https://chat.azanolabs.com) y renderiza un panel de chat flotante con vistas por rol para clientes, agentes y administradores.

**Funcionalidades:**
- Mensajería en tiempo real via WebSocket (Socket.IO)
- UI adaptada por rol: `client`, `agent`, `admin`
- Gestión de tickets y seguimiento de órdenes
- Chat directo entre agentes y clientes
- Widget flotante minimizable con animaciones
- 10 temas incluidos, con uno por defecto elegido por el admin del proyecto y una elección personal de cada usuario
- UI en inglés y español, auto-detectado del navegador del visitante
- Logo personalizado opcional por proyecto
- Compatible con mobile (iOS Safari)
- Aislado: se renderiza en un Shadow DOM con su propio CSS, sin Tailwind ni CSS del host (ver Limites conocidos)

---

## Instalación

```bash
pnpm add suportum-chat
# o
npm install suportum-chat
```

React y React DOM 19 o superior (`^19.0.0`) son peer dependencies requeridos. React 18 no está soportado:

```bash
pnpm add react react-dom
```

---

## Uso

```tsx
import { SuportumChat } from 'suportum-chat'

export default function App() {
  return (
    <>
      {/* resto de tu app */}
      <SuportumChat
        apiUrl="https://chat.azanolabs.com"
        apiKey="tu-api-key"
      />
    </>
  )
}
```

El widget monta un botón flotante fijo en la pantalla. Al hacer click abre un panel completo que se conecta al backend via WebSocket. Los usuarios pueden iniciar sesión o registrarse directamente dentro del widget. La UI se adapta según el rol del usuario autenticado.

---

## Props

| Prop | Tipo | Default | Requerido | Descripción |
|------|------|---------|-----------|-------------|
| `apiUrl` | `string` | - | Si | URL base del backend Suportum (ej. `https://chat.azanolabs.com`) |
| `apiKey` | `string` | - | Si | API key del proyecto desde el panel de Suportum |
| `position` | `'bottom-right' \| 'bottom-left' \| 'top-right' \| 'top-left'` | `'bottom-right'` | No | Esquina en pantalla del botón flotante. La posición por defecto que el admin guarda en Ajustes (Estilo, "Posición por Defecto del Botón de Chat") manda sobre esta prop, y cada usuario puede elegir su propia esquina en su dispositivo (se guarda solo en `suportum:position`, apagable con `persist={false}`), que manda sobre ambas. Orden: la elección personal de este dispositivo, luego la posición del proyecto, luego esta prop, luego `bottom-right`. La barra minimizada y, en escritorio, la ventana abierta del chat siguen la misma esquina (en móvil la ventana ocupa toda la pantalla) |
| `theme` | `'crew-dragon' \| 'light-clean' \| 'dark' \| 'cyber-soft' \| 'dusk' \| 'matrix' \| 'cyber-human' \| 'stranger-things' \| 'light' \| 'le-art'` (`'dark-dragon'` es un alias obsoleto de `'crew-dragon'`) | `'crew-dragon'` | No | Tema visual, la capa más baja: el tema del proyecto y el tema propio de cada usuario mandan sobre él. Ver [Temas](#temas) |
| `locale` | `'en' \| 'es' \| 'auto'` | `'auto'` | No | `'en'`/`'es'` fuerzan ese idioma. `'auto'` (o no pasar el prop) detecta el idioma del navegador del visitante, y cae a inglés si no es español. El toggle EN/ES propio del widget se recuerda en `localStorage` (clave `suportum:locale`) entre recargas, salvo con `persist={false}` |
| `buttonLabel` | `string` | `'Chat - Suportum'` | No | Etiqueta del botón flotante. La etiqueta que el admin guarda en Ajustes (Estilo, "Etiqueta del Botón de Chat") manda sobre esta prop. Orden: etiqueta del proyecto, luego esta prop, luego el defecto `Chat - Suportum`. Si el campo del admin queda vacío se usa la prop o el defecto |
| `userToken` | `string` | - | No | JWT pre-cargado para saltear la pantalla de login |
| `persist` | `boolean` | `true` | No | Con `true` el widget recuerda tema, idioma y tamaño de página en el `localStorage` de la página, solo con claves propias `suportum:*` (`suportum:theme`, `suportum:locale`, `suportum:pageSize`, `suportum:sound`, `suportum:position`, `suportum:button-style`, ver [Almacenamiento](#almacenamiento-y-el-prop-persist)). Con `false` no lee ni escribe nada en el storage de la página. Los tokens nunca se guardan: el access token vive en memoria y el refresh en una cookie httpOnly |
| `onSetupComplete` | `(apiKey: string) => void` | - | No | Callback que se dispara al completar la configuración inicial del proyecto |
| `onProjectReset` | `() => void` | - | No | Callback que se dispara cuando no hay ningún `apiKey` para trabajar. Usalo para limpiar cualquier clave que tu app haya guardado (ej. en `localStorage`), así la próxima carga arranca limpia |

---

## Quién controla qué

Varias opciones se pueden fijar en tres lugares: tu página (una prop), el admin del proyecto (Ajustes, se guarda en el servidor y llega a todo visitante por el público `GET /api/v1/setup/branding?api_key=...`) y cada persona. Cuando hay más de una, gana la primera de la lista. Un valor vacío, inválido o que no es texto cuenta como "no definido". Los valores que el admin puede guardar, con sus límites y códigos de error, están en la sección "Ajustes del proyecto" de `/guide` en tu backend.

| Opción | Orden, de mayor a menor | Prop |
|---|---|---|
| Tema | el tema propio de la persona (guardado en su cuenta), el tema del proyecto, la prop `theme`, `crew-dragon` | `theme` |
| Esquina del botón | la esquina propia de la persona en este dispositivo (`suportum:position`), la esquina del proyecto, la prop `position`, `bottom-right` | `position` |
| Estilo del botón | el estilo propio de la persona en este dispositivo (`suportum:button-style`), el estilo del proyecto, `beacon` | ninguna |
| Etiqueta del botón | la etiqueta del proyecto, la prop `buttonLabel`, el texto por defecto `Chat - Suportum` | `buttonLabel` |
| Título del inicio | el texto del proyecto para el idioma activo, el título por defecto | ninguna |
| Nombres de los roles | el nombre del proyecto para el idioma activo, el nombre por defecto | ninguna |
| Idioma de la interfaz | la prop `locale` cuando es `en` o `es`, la elección propia de la persona en este dispositivo (`suportum:locale`), el idioma del navegador, `en` | `locale` |
| Logo y modo mantenimiento | solo el proyecto | ninguna |

El ajuste de idioma del proyecto (`settings.language`) no se aplica a los visitantes. Donde dice "este dispositivo", la elección vive en el `localStorage` de la página y solo existe con `persist` activo. Fuente de cada regla: `src/lib/themes.ts` (`resolveTheme`), `buttonPosition.ts`, `buttonStyles.ts`, `buttonLabel.ts`, `homeTitle.ts` y `src/i18n/index.tsx`.

---

## Temas

| Id | Nombre | Descripción |
|----|--------|-------------|
| `crew-dragon` | Crew Dragon | Azul profundo con acento cian. Es el tema por defecto. Antes `dark-dragon` |
| `light-clean` | Light Clean | Fondo claro con acento azul medio |
| `dark` | Oscuro | Oscuro neutro con acento indigo. De CartumCMS |
| `cyber-soft` | Cyber Soft | Azul noche suave con acento lavanda. De CartumCMS |
| `dusk` | Dusk | Azul crepuscular con acento lavanda. De CartumCMS |
| `matrix` | Matrix | Negro con verdes de fósforo. De CartumCMS |
| `cyber-human` | Cyber Human | Violeta profundo con acento magenta. De CartumCMS |
| `stranger-things` | Stranger Things | Noche violeta con acento rojo naranja. De CartumCMS |
| `light` | Claro | Claro neutro con acento índigo. De CartumCMS |
| `le-art` | Le'Art | Lila claro con acento violeta. De CartumCMS |

- **Qué tema se aplica** (de mayor a menor): 1) el tema propio del usuario, guardado en su cuenta y leído al iniciar sesión; 2) el tema del proyecto (global), que el admin define en Ajustes, Apariencia, Global y sirve el backend; 3) el prop `theme`; 4) `crew-dragon`. **Cambio de comportamiento:** antes el prop `theme` ganaba sobre la elección guardada. Ahora el tema del proyecto y el propio del usuario ganan sobre el prop, igual que la etiqueta del botón, la posición y el título del inicio. Un valor inválido o vacío cuenta como "no hay".
- **Tema propio (cualquier rol):** elegir un tema en Ajustes, Apariencia lo guarda en la cuenta (`PATCH /api/v1/auth/me/preferences`), así que se ve igual en todos los dispositivos. "Usar el del proyecto" lo quita. `suportum:theme` es solo una copia local, para pintar el tema sin esperar la red (también en la pantalla de acceso). Se escribe cuando el usuario cambia el tema o cuando se carga la preferencia de la cuenta, se borra si la cuenta no tiene ninguna y nunca se escribe con `persist={false}`.
- **Tema del proyecto (solo admin):** en Ajustes, Apariencia el admin ve un interruptor **Personal | Global** (empieza en Personal). Global edita el tema del proyecto como borrador del formulario; al Guardar un aviso pide confirmación ("Aplicar a Todos") y solo entonces se envía `settings.theme`. Guardar el tema global nunca cambia el tema propio de nadie, tampoco el del admin. La tarjeta con la insignia de verificado es el tema por defecto del usuario actual: el del proyecto, o el prop `theme`, o `crew-dragon`.
- **Alias obsoleto:** `dark-dragon` es el id viejo de Crew Dragon. Se sigue aceptando en el prop `theme`, en un valor guardado en `localStorage` y en el `settings.theme` de un proyecto, y siempre se lee como `crew-dragon`. El widget solo escribe el id nuevo. Un valor desconocido cae a `crew-dragon`.
- El tema vive en el Shadow DOM propio del widget: el CSS de la página no puede reestilizarlo.

### Agregar un tema (contribuidores)

1. Copiá `src/styles/themes/crew-dragon.css` a `src/styles/themes/<id>.css`, cambiá el selector a `.theme-<id>` y los valores. Mantené el mismo conjunto de tokens: `tests/themeTokens.test.mts` falla si un tema declara más o menos. Los tokens derivados (`--arg-command: var(--color-accent)`) se declaran en el mismo bloque que sus fuentes, porque un `var()` se resuelve donde se declara.
2. Agregá `@import './themes/<id>.css';` en `src/styles/globals.css`.
3. Agregá la entrada en `src/lib/themes.ts` (`id`, `labelKey`, `colorScheme`, `preview`, `noteSurface`) y el id en `THEME_IDS` y en el tipo `ThemeId`.
4. Agregá la etiqueta `settings.themes.<id>` en `src/i18n/en.ts` y `src/i18n/es.ts`.

Los componentes nunca llevan colores fijos: `tests/colorLiterals.test.mts` rechaza cualquier literal hex, `rgb()`, `rgba()` o `hsl()` en `src/styles/**` fuera de `tokens.css` y `themes/*` (los colores translúcidos se escriben `rgba(var(--rgb-veil), 0.12)`). `node scripts/theme-equivalence.mjs --baseline <css>` prueba que un refactor de tokens deja idéntico el CSS compilado de un tema.

---

## Ejemplos por framework

### Astro

Envolvé el componente en React y usá `client:load` para que el widget se hidrate en el browser (requerido para Socket.IO y Zustand).

```tsx
// src/components/SupportWidget.tsx
import { SuportumChat } from 'suportum-chat'

export default function SupportWidget() {
  return (
    <SuportumChat
      apiUrl="https://chat.azanolabs.com"
      apiKey="tu-api-key"
    />
  )
}
```

```astro
---
// src/pages/index.astro
import SupportWidget from '../components/SupportWidget.tsx'
---

<SupportWidget client:load />
```

### Next.js (App Router)

Marcá el componente como Client Component porque el widget usa APIs exclusivas del browser.

```tsx
// app/components/SupportWidget.tsx
'use client'

import { SuportumChat } from 'suportum-chat'

export default function SupportWidget() {
  return (
    <SuportumChat
      apiUrl="https://chat.azanolabs.com"
      apiKey="tu-api-key"
    />
  )
}
```

```tsx
// app/layout.tsx
import SupportWidget from './components/SupportWidget'

export default function RootLayout({ children }) {
  return (
    <html>
      <body>
        {children}
        <SupportWidget />
      </body>
    </html>
  )
}
```

### Vite + React

```tsx
// src/App.tsx
import { SuportumChat } from 'suportum-chat'

export default function App() {
  return (
    <>
      <TuApp />
      <SuportumChat
        apiUrl="https://chat.azanolabs.com"
        apiKey="tu-api-key"
        theme="light-clean"
        locale="es"
        position="bottom-left"
      />
    </>
  )
}
```

---

## Compatibilidad de navegadores

El widget necesita Shadow DOM, capas de cascada CSS (`@layer`), `color-mix()` y el selector `:host` (todos los navegadores actuales).

Usa la **capa superior** del navegador (Popover API) cuando existe: Chrome y Edge 114 o superior, Firefox 125 o superior, Safari 17 o superior. Sin ella (navegadores antiguos, o si `showPopover()` falla) el widget sigue funcionando y cae al `z-index: 2147483647`. En ese caso un ancestro con `transform`, `filter`, `contain`, `will-change`, `perspective` o su propio contexto de apilamiento puede desplazarlo, recortarlo o cubrirlo, asi que monta `<SuportumChat />` directamente bajo `<body>` (o bajo un nodo sin esas propiedades).

Las verificaciones automaticas corren solo en Chrome. Safari, iOS Safari y Firefox aun no estan verificados, ver [Limites conocidos](#limites-conocidos).

---

## Aislamiento (Shadow DOM)

El widget se monta dentro de un Shadow DOM (`mode: 'open'`) alojado en un unico elemento `<suportum-chat-host>`, y trae su propio CSS dentro de ese shadow root. No necesita nada de tu pagina ni la toca:

- **Sin Tailwind ni CSS del host.** Funciona igual en una pagina con Tailwind, Bootstrap, CSS puro o sin CSS. No agrega nada a `document.head` y no hay hoja de estilos que importar.
- **El CSS del host no cambia su aspecto.** Verificado en Chrome contra una pagina hostil de prueba: resets globales (`* { all: unset !important }`), `button { display: none !important }`, `html { font-size: 62.5% }`, `html { zoom: 1.5 }`, `direction: rtl`, clases como `.btn` o `.modal`, reglas `:focus`, variables CSS del host, `@keyframes` y `@font-face` con los mismos nombres y una regla `::backdrop` global. Los estilos calculados y la geometria del widget son identicos a los de una pagina sin CSS. Sus estilos no se filtran hacia afuera.
- **El JavaScript del host no lo rompe.** Un manejador de la pagina (fase de burbuja sobre `document`, `window` o un ancestro) que cancele teclas, robe el foco o bloquee el scroll no recibe lo que pasa dentro del widget: el elemento host detiene los eventos de teclado, entrada de texto, portapapeles, puntero, clic, rueda, toque y foco antes de que salgan del widget. Teclear, pegar, seleccionar texto y hacer scroll dentro del widget funciona como en una pagina limpia, y los atajos de tu sitio (por ejemplo `/` para buscar) no se disparan mientras el usuario escribe en el widget. Un manejador registrado en fase de **captura** sobre `window` o `document` corre antes que el widget y no se puede neutralizar, ver [Limites conocidos](#limites-conocidos).
- **El comportamiento tambien esta aislado.** No usa `history.pushState`, `popstate`, `document.title`, clases del body ni bloqueo de scroll, y solo guarda claves propias `suportum:*` en `localStorage` (ver mas abajo). Sus propios listeners sobre `window` y `document` se retiran al desmontarse.
- **Capa superior.** En navegadores con la Popover API el elemento host se promueve a la capa superior del navegador (`popover="manual"`, sin cierre al hacer clic fuera, sin manejo de Escape, sin foco automatico). Una regla `::backdrop` de tu pagina no tiñe ni desenfoca tu pagina (el widget neutraliza el backdrop de su propio host; verificado midiendo pixeles). El widget reafirma su posicion cada vez que el usuario lo abre. Efectos secundarios: `document.querySelector(':popover-open')` en tu pagina tambien encuentra al host del widget, y un `<dialog>.showModal()` o un popover que tu sitio abra despues del widget queda encima de el.
- **Fuentes.** El widget nunca nombra una familia concreta (ni `Inter`, ni `Roboto`, ni `Arial`...), solo palabras clave genericas: `system-ui, ui-sans-serif, sans-serif` para el texto y `monospace` para el codigo. Las fuentes que tu pagina declara con `@font-face` son visibles dentro de un shadow root y reemplazarian a una familia con nombre. Usa la fuente de interfaz del sistema del visitante.
- **Seguro con SSR y React StrictMode.** En el servidor renderiza solo un `<suportum-chat-host>` vacio; el shadow root y su contenido se crean en el navegador tras montar.
- **Los tamanos estan en `px`.** El widget no escala con `html { font-size }` ni con la preferencia de tamano de fuente base del navegador.

Sin cambios de API: los props de `SuportumChat` y `persist` son los mismos. El contexto de React de tus propios providers alrededor de `<SuportumChat />` sigue llegando al widget (se renderiza mediante un portal). `ThemeProvider` e `I18nProvider`, si los renderizas fuera de `<SuportumChat />`, son providers de contexto simples: su contenedor `theme-*` no tiene estilos fuera del widget.

---

## Almacenamiento y el prop `persist`

Por defecto (`persist={true}`) el widget recuerda sus preferencias en el `localStorage` de la pagina, siempre con su propio prefijo `suportum:`:

| Clave | Contenido |
|-------|-----------|
| `suportum:theme` | Copia local del tema propio del usuario (la cuenta es la fuente de verdad): uno de los diez ids de tema (`crew-dragon`, `light-clean`, `dark`, `cyber-soft`, `dusk`, `matrix`, `cyber-human`, `stranger-things`, `light`, `le-art`), se escribe cuando el usuario cambia el tema o se carga la preferencia de la cuenta, y se borra si la cuenta no tiene ninguna (un `dark-dragon` guardado se sigue leyendo como `crew-dragon`) |
| `suportum:locale` | `en` o `es`, se escribe cuando el usuario cambia el idioma |
| `suportum:pageSize` | tamano de pagina de las listas por dispositivo |
| `suportum:sound` | si el sonido de aviso de mensajes esta activo o apagado, se escribe cuando el usuario lo cambia en sus ajustes |
| `suportum:position` | esquina del boton de chat elegida por el usuario en este dispositivo, se escribe solo cuando el usuario la cambia (la borra "Usar la del proyecto") |
| `suportum:button-style` | estilo del boton de chat (`beacon`, `dot`, `outline`, `pill`, `neon`, `glass`, `hex`, `radar` o `bubble`) elegido por el usuario en este dispositivo, se escribe solo cuando el usuario lo cambia (lo borra "Usar el del proyecto") |

Las claves de versiones anteriores (`suportum-theme`, `suportum-locale`) se migran una vez a los nombres nuevos y se borran. Con `persist={false}` el widget nunca lee ni escribe el storage de la pagina. Nunca guarda tokens: el access token vive en memoria y el refresh en una cookie httpOnly que pone el backend. Dos widgets en una misma pagina con distinto `persist`: el tema y el idioma siguen el `persist` de cada widget, la preferencia compartida de tamano de pagina sigue al ultimo montado.

---

## Red y requisitos de CSP

Lo que sigue sale del código de este paquete (`src/`) y del `dist/index.mjs` compilado. NO se probó en una página con una Content-Security-Policy real, así que toma las directivas como derivadas, no verificadas.

| Qué hace el widget | Dónde | Directiva de CSP que necesita |
|---|---|---|
| `fetch` a `<apiUrl>/api/v1/...` (login, sesión, marca, tickets, órdenes y el resto), con `credentials: 'include'` | el origen de la API (`apiUrl`) | `connect-src` con ese origen |
| Un WebSocket de Socket.IO a `<apiUrl>/<apiKey>`, solo transporte WebSocket (sin long polling HTTP) | el origen de la API | `connect-src` con la forma `wss:` de ese origen |
| Logo del proyecto e imágenes del chat, como `<img>` hacia `<apiUrl>/uploads/...` | el origen de la API | `img-src` con ese origen |
| Vista previa de la imagen que vas a enviar y del logo que subes (`URL.createObjectURL`) | la página, desde una URL `blob:` | `img-src blob:` |
| Descarga de una imagen: `fetch` de la URL de la imagen y luego un enlace `blob:`. Si falla abre la imagen en otra pestaña | el origen de la API | `connect-src` con ese origen |
| Dos sonidos (aviso de mensaje, tema Stranger Things), embebidos en el bundle como URLs `data:` y reproducidos con `new Audio` | dentro del bundle | `media-src data:` |
| El CSS del widget, un elemento `<style>` dentro del shadow root, sin nonce | dentro del bundle | `style-src 'unsafe-inline'` (si no, la página no puede dar estilo al widget) |

- Al cargar la página, antes de abrir el chat, el widget pide a la API la marca pública (`GET /api/v1/setup/branding?api_key=<apiKey>`, sin cookies) e intenta restaurar la sesión con `POST /api/v1/auth/refresh` (con la cookie de refresh).
- Sin `eval`, sin `new Function`, sin `<script>` en línea, sin script externo, sin worker, sin `<iframe>`, sin `innerHTML` y sin `sendBeacon` en el bundle compilado. Sin fuentes web (no hace falta `font-src`): solo usa palabras clave de fuentes del sistema. Sin peticiones a terceros.
- El pie tiene un enlace a `https://azanolabs.com` (`target="_blank"`, `rel="noopener noreferrer"`). Es solo un enlace: no se pide nada hasta que el visitante hace clic.
- `ShadowHost` aplica unos pocos estilos al elemento host por el CSSOM (`style.setProperty`), no por atributos `style` en el marcado. Es la única excepción de estilo en línea permitida del paquete.
- Cookie de refresh: la API la fija como `HttpOnly; Secure; SameSite=None` con path `/api/v1/auth`. Cuando tu página y la API están en sitios distintos es una cookie de terceros: la API debe servirse por HTTPS, y un navegador que bloquea cookies de terceros no puede restaurar la sesión tras recargar (el visitante vuelve a iniciar sesión). No verificado en Safari, iOS Safari ni Firefox.
- CORS: la API responde reflejando el `Origin` de la petición, con credenciales permitidas. Qué sitio puede usar un proyecto lo decide el proyecto (`enforce_domain` y el dominio vinculado), no el CORS.

Un punto de partida para una política (derivada, no probada), para un backend en `https://chat.azanolabs.com`:

```text
connect-src 'self' https://chat.azanolabs.com wss://chat.azanolabs.com;
img-src 'self' https://chat.azanolabs.com blob:;
media-src data:;
style-src 'self' 'unsafe-inline';
```

---

## Privacidad

- **En el navegador del visitante:** solo las claves `suportum:*` en `localStorage` (ver [Almacenamiento](#almacenamiento-y-el-prop-persist)), y ninguna con `persist={false}`. Los tokens nunca se guardan: el access token vive en memoria y el refresh token es una cookie `HttpOnly` de la API.
- **Se envía a la API:** lo que el visitante escribe y hace en el chat (mensajes, imágenes, tickets, órdenes), sus datos de login y la `apiKey` pública del proyecto. La página donde corre el widget se identifica por la cabecera `Origin` del navegador, que la API compara con el dominio vinculado al proyecto cuando `enforce_domain` está activo.
- **No se envía a ningún otro lado:** el widget no tiene analítica, ni rastreo, ni peticiones a terceros. No lee el contenido, las cookies ni el storage de tu página. No toca el historial, el título ni las clases del body de tu página.

---

## Peso del bundle

Medido sobre el `dist/index.mjs` compilado de esta versión (minificado, con tree-shaking):

| | Tamaño |
|---|---|
| `dist/index.mjs` | 1.100.307 bytes (cerca de 1,05 MiB), 331.655 bytes con gzip (cerca de 324 KiB) |
| de ellos el CSS compilado, en un solo string | cerca de 327 KB, cerca del 30 % |
| de ellos los dos sonidos embebidos | cerca de 194 KB, cerca del 18 % |

`react`, `react-dom`, `socket.io-client`, `zustand` y `lucide-react` NO están en ese archivo: son dependencias que agrega tu bundler (solo los iconos de Lucide que el widget importa llegan a tu build). El tamaño de arriba es el del widget en sí. Las cifras cambian con cada versión: vuelve a medir con `pnpm build` y mira `dist/index.mjs`.

---

## Boton atras en Android

El widget ya no agrega entradas al historial. En Android el boton atras del sistema ya no cierra el modo ventana del widget: navega tu pagina como en cualquier otro sitio. La flecha atras del encabezado del widget sigue volviendo atras dentro del widget.

---

## Limites conocidos

Lo que el aislamiento no cubre (y por que):

- **Un ancestro con `display: none`** (o `content-visibility: hidden`) oculta el host y todo lo que contiene. Si tu sitio oculta el nodo donde se monta el widget, el widget no se ve.
- **Manejadores del sitio en fase de captura** sobre `window` o `document` (`addEventListener(type, fn, true)`) corren antes que cualquier codigo del widget. Si cancelan teclas, clics o foco, teclear y hacer clic en el widget se rompe. Esto no se puede neutralizar desde dentro de la pagina.
- **Un `<dialog>.showModal()` o un popover que tu sitio abra despues del widget** queda encima de el en la capa superior (un modal ademas deja al widget inerte mientras esta abierto). Abrelo antes de montar el widget, o deja que el usuario vuelva a abrir el widget (reafirma su posicion).
- **Navegadores sin la Popover API** usan `z-index` como respaldo: ver [Compatibilidad de navegadores](#compatibilidad-de-navegadores).
- **Tu propio arbol de React.** El widget se renderiza mediante un portal de React, asi que los manejadores de React de ancestros en TU arbol (por ejemplo un `onKeyDown` en un `div` que envuelve a `<SuportumChat />`) siguen recibiendo sus eventos sinteticos por la propagacion propia de React. Monta el widget como hermano de esos contenedores.
- **Cambios de `html { zoom }` posteriores al montaje** se compensan al redimensionar la ventana o al abrir el widget, no en el instante en que ocurren (el navegador no avisa de ese cambio).
- **No verificado:** Safari, iOS Safari y Firefox (las verificaciones automaticas corren en Chrome) y el teclado virtual de iOS y Android (sin dispositivo).
- **Preferencias del usuario** como el zoom del navegador, `prefers-reduced-motion` y `prefers-color-scheme` llegan al widget por diseno, como llegan a cualquier pagina.

---

## Probar el aislamiento

El repositorio (no el paquete npm) trae verificaciones automaticas que prueban el aislamiento en un navegador real. Viven en `apps/demo/isolation/` y se ejecutan desde la carpeta del paquete:

Puerta de publicacion recomendada (unos minutos): `pnpm typecheck && pnpm test:full && node scripts/audit-css.mjs && node scripts/isolation-run.mjs && pnpm smoke:consumer`. `pnpm smoke:consumer` empaca el paquete con `pnpm pack`, instala el tarball en un proyecto consumidor minimo y aparte (Vite + React, sin alias a `src`, con los paquetes de terceros enlazados del monorepo porque no hay red), renderiza el widget en una pagina con CSS hostil basico y un manejador de teclado hostil, y comprueba en Chrome headless que el host tiene shadow root abierto, que el CSS del widget esta dentro (ninguno en `document`), que el login abre con un clic real, que la geometria del panel y el color de un boton son iguales a los de la misma pagina sin CSS hostil, que teclear `a b/c` da `a b/c` y que no hay errores de consola (unos 10 segundos; borra su carpeta temporal y sus enlaces). Las verificaciones largas de abajo (`--live`, `--residue`, `--mutation-test`) se ejecutaron una vez con sus resultados registrados en el spec y son OPCIONALES: corrilas cuando cambies el aislamiento.

```bash
pnpm test:full                              # construye el paquete y corre todas las pruebas unitarias (sin el build, las pruebas que necesitan dist/ se omiten con un aviso visible)
node scripts/audit-css.mjs                  # audita el CSS compilado (tras pnpm build)
node scripts/isolation-run.mjs              # construye la demo en una carpeta temporal, levanta su propio servidor estatico y Chrome headless
node scripts/isolation-run.mjs --dist ../../apps/demo/dist   # reutiliza un build de la demo
node scripts/isolation-run.mjs --base-url http://localhost:<puerto-alto>   # contra un servidor que ya corre (nunca tus puertos de desarrollo, como 5173 u 8001)
node scripts/isolation-run.mjs --pages hostile --scenarios login --screenshots ./shots   # subconjuntos y capturas PNG
node scripts/isolation-run.mjs --residue    # corre tambien los residuos documentados, que deben fallar
node scripts/isolation-run.mjs --mutation-test   # vacia el CSS del host en una copia temporal: el runner debe fallar
pnpm smoke:consumer                         # empaca el paquete y lo usa desde un proyecto consumidor aparte
```

Requiere Chrome o Chromium (define `CHROME_PATH` si no esta en una ruta estandar) y Node 22 o superior. Abre cuatro paginas: `clean.html` (sin CSS del host, la referencia), `hostile.html` (CSS extremo, variables CSS, una regla `::backdrop` global y manejadores de JavaScript hostiles), `host-tailwind.html` (Tailwind v4 real) y `host-plain.html` (CSS puro de un sitio normal), cada una con los escenarios `login`, `register`, `error`, `register-error` y `connection` y los temas oscuro y claro, contra un backend falso determinista (sin red). Primero prueba que cada host esta realmente activo (una pagina cuyo CSS no se aplico pasaria por vacuidad), despues compara una huella de cada nodo del widget (estilos calculados y geometria) contra la pagina limpia, comprueba que el widget no altera tu pagina (historial, almacenamiento, globales, head, foco, scroll, listeners), mide pixeles para el `::backdrop` y teclea, pega, selecciona y hace scroll dentro del widget con entrada real del navegador mientras los manejadores hostiles estan instalados. Imprime una tabla PASS/FAIL y sale con codigo 1 si algo falla. Tambien puedes abrir cualquier pagina a mano en el servidor de desarrollo de la demo (`/isolation/hostile.html?scenario=register&theme=light`) y leer el informe en pantalla. Detalles: `frontend/features/19-feature-style-isolation.md`.

### Probar el aislamiento con sesion iniciada (modo live)

```powershell
node scripts/isolation-run.mjs --live                       # todos los roles x paginas x temas y las verificaciones funcionales
node scripts/isolation-run.mjs --live --roles admin --pages hostile,clean --themes dark   # un subconjunto
node scripts/isolation-run.mjs --live --no-functional       # solo el recorrido de huellas de estilo
node scripts/isolation-run.mjs --live --no-walk --pages hostile,clean   # solo las verificaciones funcionales (ids `live-*`)
```

`--live` necesita el entorno virtual del backend (`backend/.venv`). Siembra una base SQLite **temporal** con datos deterministas (usuarios de los tres roles, historial de General, 45 tickets, pedidos, chats directos), arranca un **backend real en un puerto alto libre** con variables de entorno explicitas que anulan cualquier `.env` (`DATABASE_URL` y `UPLOAD_DIR` temporales, `SECRET_KEY` de prueba, correo desactivado) y conduce Chrome con eventos CDP reales (texto, clics, teclas, portapapeles, rueda) por todas las apps que ve cada rol. Nunca lee `backend/.env`, no toca `backend/data` ni `backend/uploads`, no usa el puerto 8001 ni el 5173 y no envia correo. Las cuentas y contrasenas de prueba se generan en cada corrida y se borran con la carpeta temporal. Sale con codigo 1 si hay una diferencia o un check fallido. El check del teclado virtual se reporta como no medible (`N/M`) y no cuenta como PASS. Detalles: `frontend/features/19-feature-style-isolation.md`, seccion 11.

---
## Como funciona

1. El widget renderiza un botón flotante fijo en la esquina de la pantalla.
2. Al hacer click abre un panel y establece una conexión WebSocket a `apiUrl/{apiKey}` via Socket.IO.
3. Si no se pasa ningún `apiKey`, el widget muestra un asistente de configuración inicial para crear un proyecto (nombre, cuenta admin, y un logo opcional: PNG/JPG/GIF/WebP, máx 2MB, redimensionado automáticamente a 512px). Devuelve un `apiKey` nuevo via `onSetupComplete`.
4. Si el `apiKey` no corresponde a ningún proyecto en el backend, o pertenece a un dominio distinto al que se registró originalmente, el widget muestra una pantalla explicativa en vez del formulario de login, nunca falla en silencio.
5. Si no, el usuario inicia sesión o se registra dentro del widget. El JWT se almacena en memoria (Zustand) y no se persiste más allá de la sesión.
6. La UI cambia entre tres vistas por rol:
   - **Client**: chat general, tickets, órdenes, perfil
   - **Agent**: chat general, mensajes directos, cola de tickets, tablero de órdenes, perfil
   - **Admin**: todas las vistas de agente más gestión de usuarios y configuración (incluyendo cambiar el logo del proyecto)
   - Los admin pueden renombrar los tres roles en **Ajustes > Roles**, con un nombre para cada idioma (español e inglés). Cada idioma es independiente: un idioma sin nombre propio usa su nombre por defecto, aunque el otro idioma tenga uno.
7. Cerrar el widget desconecta el socket. Minimizarlo mantiene la conexión activa y muestra una barra compacta en desktop o el botón flotante en mobile.

---

## Licencia

MIT
