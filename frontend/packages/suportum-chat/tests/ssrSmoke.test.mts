// SSR seguro (feature 19 fase 2): el servidor emite solo el host vacio. Se omite si no hay dist (`pnpm build`).
// Lo mismo, a mano: `node scripts/ssr-smoke.mjs`.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { warnIfDistMissing } from './helpers/distWarning.mts'
import { checkHtml, hasDist, runSmoke } from '../scripts/ssr-smoke.mjs'

const skip = warnIfDistMissing('ssrSmoke.test.mts', !hasDist()) ? 'dist/ no existe: ejecutar pnpm test:full (o pnpm build)' : false

test('renderToString del dist (CJS y ESM) emite solo <suportum-chat-host> vacio y no usa window ni document', { skip }, async () => {
  const results = await runSmoke()
  assert.equal(results.length, 2)
  for (const r of results as { label: string; problems: string[] }[]) assert.deepEqual(r.problems, [], r.label)
})

test('checkHtml detecta contenido del widget y host ausente', () => {
  assert.deepEqual(checkHtml('<suportum-chat-host></suportum-chat-host>'), [])
  assert.ok(checkHtml('<div></div>').length > 0)
  assert.ok(checkHtml('<suportum-chat-host><div class="suportum-root"></div></suportum-chat-host>').length > 0)
  assert.ok(checkHtml('<suportum-chat-host><style>.a{}</style></suportum-chat-host>').length > 0)
})
