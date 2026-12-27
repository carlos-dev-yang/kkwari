// Exercise the emitted files from disk. No repository JS imports or npm dependencies.
import assert from 'node:assert/strict'
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

function read(file) {
  const stat = lstatSync(file)
  assert.ok(stat.isFile() && stat.nlink === 1 && realpathSync(file) === resolve(file), 'Non-local artifact ' + file)
  return readFileSync(file)
}

const json = (file) => JSON.parse(read(file))
function current(base) {
  const metadata = json(base + '/current.json')
  const { key, dir } = metadata
  assert.match(key, /^[a-f0-9]{16}$/)
  assert.equal(dir, base + '/' + key)
  assert.equal(realpathSync(dir), resolve(dir), 'Non-local artifact ' + dir)
  return metadata
}

const { dir: examples, serve } = current('dist/examples')
assert.equal(serve, 'python3 -m http.server 4185 --bind 127.0.0.1 --directory ' + examples, 'Non-local static server')
const assets = ['index.html', 'quote.html', 'blue.json', 'prices.mjs']
const ids = ['booking', 'vote', 'edition', 'supply', 'press', 'rates']
assert.deepEqual(readdirSync(examples).sort(), [...assets, ...ids].sort())
for (const file of assets) assert.ok(read(examples + '/' + file).length, file)

// A parent checkout's dependencies cannot repair an incomplete standalone kit.
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL !== import.meta.url)
      assert.match(specifier, /^\.\/[a-zA-Z0-9_-]+\.mjs$/, 'Non-local static import')
    return next(specifier, context)
  },
})
let quoteKrw
for (const id of ids) {
  const pkg = current('dist/packages/' + id)
  const served = examples + '/' + id
  assert.equal(pkg.entry, pkg.dir + '/index.mjs')
  assert.equal(realpathSync(served), resolve(served), 'Non-local artifact ' + served)
  const files = readdirSync(pkg.dir).sort()
  assert.deepEqual(readdirSync(served).sort(), files, 'Mismatched static files ' + id)
  for (const file of files) {
    const bundled = read(pkg.dir + '/' + file)
    assert.ok(read(served + '/' + file).equals(bundled), 'Mismatched static bytes ' + id + '/' + file)
  }
  for (const dir of [pkg.dir, served]) {
    const load = (name) => import(pathToFileURL(dir + '/' + name))
    const api = await load('index.mjs')
    assert.equal(api.moduleName, id)
    const contract = json(dir + '/contract.json')
    assert.equal(contract.id, id)
    assert.equal(api.version, contract.version)
    assert.equal(pkg.version, contract.version)
    assert.equal(pkg.wireId, contract.wireId)
    for (const fn of ['open', 'openView', 'openApp', 'externalStore']) assert.equal(typeof api[fn], 'function')

    // Link the Worker dependency graph in Node. Browser execution is a separate test.
    globalThis.self = {}
    try {
      await load('worker.mjs')
      assert.equal(typeof self.onmessage, 'function')
    } finally {
      delete globalThis.self
    }
    const module = await WebAssembly.compile(read(dir + '/engine.wasm'))
    if (id === 'edition') {
      const { controller, close } = await api.openView({ module })
      try {
        const result = await controller.send(controller.getSnapshot().actions[0], { copies: 101, inks: 2 })
        quoteKrw = result.rows[0].totalKrw
        assert.equal(quoteKrw, 15760)
      } finally {
        await close()
      }
    }
  }
}
console.log(JSON.stringify({ staticPackages: ids, examples, quoteKrw }))
