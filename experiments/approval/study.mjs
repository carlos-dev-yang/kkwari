// Review all participants' code before running it. These checks start real
// browser sessions against a disposable local test service. No live endpoint.
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { check, endpoints, instructions, recount, records, sha, summary } from './report.mjs'
export { recount, summary } from './report.mjs'

const read = name => readFileSync(name, 'utf8')
const json = name => JSON.parse(read(name))

function identity(app) {
  const hash = name => sha(readFileSync(join(app, name)))
  return { archiveSha256: hash('vendor/kkwari-0.4.0.tgz'), wasmSha256: hash('dist/kkwari/engine.wasm'),
    buildId: JSON.parse(read(join(app, 'dist/kkwari/binding.mjs')).replace(/^export default /, '')).buildId,
    goSha256: hash('club') }
}

function prepare(arm, path) {
  const app = realpathSync(path)
  const task = instructions(arm)
  const setup = { arm, taskSha256: sha(task), product: identity(app), app }
  const dir = mkdtempSync(join(tmpdir(), 'order-panel-'))
  writeFileSync(join(dir, 'setup.json'), JSON.stringify(setup))
  writeFileSync(join(dir, 'work.mjs'),
    'import { operate } from ' + JSON.stringify(import.meta.url) + '\nawait operate(process.argv.slice(2))\n')
  return dir
}

async function measure(app, arm, source, full) {
  const { observe } = await import('./observer.mjs')
  const start = Date.now()
  const observation = await observe({ app, arm, source, full })
  return { ...observation, ms: Date.now() - start }
}

export async function operate([op, ...args]) {
  const { app, arm, taskSha256, product } = json('setup.json')
  assert.equal(taskSha256, sha(instructions(arm)))
  const log = 'events.jsonl'
  const events = existsSync(log) ? read(log).trim().split('\n').map(JSON.parse) : []
  const now = Date.now()
  if (events.length >= 12 || events.at(-1)?.op === 'finish' || now - events[0]?.at > 420000)
    throw Error('Trial closed')
  const event = { at: now, op }
  const panel = 'panel.mjs'
  let message
  if (args.length === 0 && (op === 'start') === !events.length) {
    if (op === 'start') message = instructions(arm)
    if (op === 'put') {
      const source = read(0)
      const bytes = Buffer.byteLength(source)
      if (bytes > 0 && bytes <= 16000) {
        writeFileSync(panel, source)
        Object.assign(event, { bytes, source })
        message = 'saved'
      }
    }
    if (op === 'read') message = existsSync(panel) ? read(panel) : 'empty'
    if ((op === 'check' || op === 'finish') && existsSync(panel)) {
      const source = read(panel)
      event.submission = sha(source)
      if (op === 'check') {
        assert.deepEqual(identity(app), product)
        const { ms, ...result } = await measure(app, arm, source, false)
        event.public = result
        event.publicMs = ms
        message = JSON.stringify(result)
      } else message = 'finished'
    }
  }
  event.ok = !!message && event.public?.pass !== false
  if (!message) message = 'Invalid operation. Start once and provide a complete module up to 16000 bytes.'
  event.returned = Buffer.byteLength(message)
  appendFileSync(log, JSON.stringify(event) + '\n')
  console.log(message)
  if (!event.ok) process.exitCode = 1
}

async function grade(dir) {
  const { app, ...setup } = json(join(dir, 'setup.json'))
  assert.deepEqual(identity(app), setup.product)
  const events = read(join(dir, 'events.jsonl')).trim().split('\n').map(JSON.parse)
  const offset = events[0].at
  const submissions = {}, outcomes = {}
  for (const e of events) {
    e.at -= offset
    if (e.source !== undefined) {
      e.submission = sha(e.source)
      submissions[e.submission] = e.source
      delete e.source
    }
  }
  for (const key of endpoints(events).keys)
    outcomes[key] = await measure(app, setup.arm, submissions[key], true)
  const record = { ...setup, events, submissions, outcomes }
  recount(record)
  return record
}

async function replay(app) {
  const product = identity(app)
  const all = records()
  const results = []
  for (const {name,r} of all) {
    for (const [key, expected] of Object.entries(r.outcomes)) {
      const actual = await measure(app, r.arm, r.submissions[key], true)
      for (const field of ['pass','stage','observations','orderAttempts','storedOrders','staleAttempts','amountsKrw'])
        assert.deepEqual(actual[field], expected[field], name + ' ' + field)
      results.push({ name, ...actual })
    }
  }
  assert.deepEqual(product, identity(app))
  return { product, results }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [cmd, a, b] = process.argv.slice(2)
  if (cmd === 'prepare') console.log(prepare(a, b))
  else if (cmd === 'grade') console.log(JSON.stringify(await grade(resolve(a))))
  else if (cmd === 'replay') console.log(JSON.stringify(await replay(realpathSync(a)), null, 2))
  else if (cmd === 'summary') console.log(JSON.stringify(summary(), null, 2))
  else if (cmd === '--check') check()
  else throw Error('Use prepare ARM APP, grade DIR, summary, --check, or replay APP')
}
