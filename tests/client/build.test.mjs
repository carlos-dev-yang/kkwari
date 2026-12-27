import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkBoundary } from '../../scripts/client/boundary.mjs'

const graph = (edges) =>
  Object.fromEntries(
    Object.entries(edges).map(([key, paths]) => [key, { imports: paths.map((path) => ({ path })) }]),
  )
test('show the first invalid import path to a UI author, even through a circular or split dependency', () => {
  const inputs = graph({
    'client/events.mjs': [],
    'client/io.mjs': ['client/events.mjs'],
    'client/part.jsx': ['client/entry.mjs', 'client/io.mjs'],
    'client/entry.mjs': ['client/part.jsx', 'client/browser.mjs'],
    'client/browser.mjs': ['runtime/controller.mjs'],
    'runtime/controller.mjs': [],
  })
  assert.throws(() => checkBoundary('app', inputs), {
    message: 'UI_IMPORTS_WORKER client/io.mjs (client/entry.mjs -> client/part.jsx -> client/io.mjs)',
  })
  inputs['client/part.jsx'].imports.length = 1
  assert.doesNotThrow(() => checkBoundary('app', inputs))
})
test('the Worker cannot acquire a renderer via a component library', () => {
  const inputs = graph({
    'client/worker.mjs': ['client/engine.mjs'],
    'client/engine.mjs': ['adapters/realtime.mjs', 'node_modules/@vue/runtime-core/index.js'],
    'adapters/realtime.mjs': ['runtime/controller.mjs'],
  })
  assert.throws(
    () => checkBoundary('worker', inputs),
    /WORKER_IMPORTS_UI node_modules\/@vue\/runtime-core\/index.js/,
  )
  inputs['client/engine.mjs'].imports.length = 1
  assert.doesNotThrow(() => checkBoundary('worker', inputs))
})
