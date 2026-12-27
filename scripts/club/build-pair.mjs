// Check two real Print Club builds without modifying either installation.
// One deployment has the correct binding but the other build's engine.wasm.
// Login is explicit. A mismatch must be caught before any Worker API call.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { launch } from '../browser.mjs'
import { deployment } from './launch.mjs'
import { controlledLink } from './link.mjs'

assert.equal(process.argv.length, 4, 'Usage: node scripts/club/build-pair.mjs <installed club> <second dist/kkwari>')
const app = resolve(process.argv[2])
const roots = [join(app, 'dist/kkwari'), resolve(process.argv[3])]
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const builds = roots.map((root) => {
  const binding = JSON.parse(readFileSync(join(root, 'binding.mjs'), 'utf8').replace(/^export default /, ''))
  const { buildId, wasmSha256 } = binding
  assert.equal(wasmSha256, digest(readFileSync(join(root, 'engine.wasm'))))
  return { buildId, wasmSha256 }
})
assert.notEqual(builds[0].wasmSha256, builds[1].wasmSha256, 'Two distinct binaries are required')

async function check(browser, client, binary) {
  const root = mkdtempSync(join(tmpdir(), 'kkwari build pair '))
  const server = deployment(root)
  let link, page
  try {
    for (const name of ['club', 'web']) cpSync(join(app, name), join(root, name), { recursive: true })
    const output = join(root, 'dist/kkwari')
    cpSync(roots[client], output, { recursive: true })
    copyFileSync(join(roots[binary], 'engine.wasm'), join(output, 'engine.wasm'))
    const { url, codes } = await server.start()
    link = await controlledLink(url)
    page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.name))
    await page.goto(link.url + '/probe')
    const result = await page.evaluate(async (password) => {
      const login = await fetch('/api/login', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'mina', password }),
      })
      if (!login.ok) throw Error('Login failed')
      const { startKkwari } = await import('/kkwari/index.mjs')
      try {
        const app = await startKkwari()
        const modules = Object.keys(app.controller.getSnapshot()).sort()
        await app.close()
        return { modules }
      } catch (e) {
        return { code: e.code }
      }
    }, codes.mina)
    assert.deepEqual(errors, [])
    assert.equal(link.log[0].action, '/api/login')
    if (client === binary) {
      assert.deepEqual(result, { modules: ['gallery', 'market', 'pulse', 'social'] })
      assert(link.log.length > 1)
    } else {
      assert.deepEqual(result, { code: 'INCOMPATIBLE' })
      assert.equal(link.log.length, 1)
      assert.deepEqual(link.counts(), [0, 0])
    }
    return { client, binary, ...result, afterLogin: link.log.length - 1 }
  } finally {
    await page?.close()
    await link?.close()
    await server.close()
    rmSync(root, { recursive: true, force: true })
  }
}

const browser = await launch('chromium')
try {
  const results = []
  for (const client of [0, 1])
    for (const binary of [0, 1]) results.push(await check(browser, client, binary))
  console.log(JSON.stringify({ chromium: browser.version(), builds, results }))
} finally {
  await browser.close()
}
