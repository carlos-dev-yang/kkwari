import assert from 'node:assert/strict'
import { cpSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { root } from '../../node/paths.mjs'
import { startCatalogue } from '../../server/catalogue.mjs'
import { compilePlan } from '../../publication/plan.mjs'
import { reader } from '../../publication/source.mjs'
import { site } from '../../publication/site.mjs'
import { listen } from '../../publication/http.mjs'
import { decodeInput } from '../../publication/input.mjs'
import expected from './expect.json' with { type: 'json' }

export { expected }
export const origin = 'https://relay.example'
export const read = (file) => readFileSync(file, 'utf8')
export function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kkwari-public-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
export function edit(dir) {
  for (const f of ['pages', 'reads', 'site.json'])
    cpSync(root + 'publication/' + f, join(dir, f), { recursive: true, force: true })
  return (name, mutate) => {
    const file = join(dir, name + '.json')
    if (typeof mutate === 'string') return writeFileSync(file, mutate)
    const v = JSON.parse(read(file))
    mutate(v)
    writeFileSync(file, JSON.stringify(v))
  }
}

export async function backend(t, { plan = compilePlan(), ...options } = {}) {
  const file = join(scratch(t), 'data.sqlite')
  const service = await startCatalogue({ file, scope: 'public', ...options })
  let stopped = false
  const stop = async () => {
    if (!stopped) {
      stopped = true
      await service.close()
    }
  }
  t.after(stop)
  const source = reader(plan, service.connection)
  t.after(() => source.close())
  return {
    file,
    service,
    plan,
    source,
    stop,
    async open(mode = 'static', options = {}) {
      const snapshot = await site(plan, source, { origin, mode })
      const app = await listen(() => snapshot, { decodeInput, ...options })
      t.after(app.close)
      return { ...app, snapshot }
    },
  }
}

export const asyncJson = async (response, status = 200) => {
  assert.equal(response.status, status)
  assert.match(response.headers.get('content-type'), /^application\/json/)
  return response.json()
}
export const fetchJson = (url, options, status) => fetch(url, options).then((r) => asyncJson(r, status))
export function noLeak(bytes, extra = []) {
  const raw = bytes.toString()
  for (const field of [...expected.private, ...extra])
    assert.equal(raw.includes(field), false, 'private ' + field)
}
