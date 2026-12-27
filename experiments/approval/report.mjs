// Recount the frozen study from data only. Never import or evaluate submitted modules.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brief } from './brief.mjs'

const summarySha256 = 'b5d611f60e4cc82cdbebd1b75519f4f36eaab381de4b8884db8a180b616fab73'
const natural = n => assert(Number.isSafeInteger(n) && n >= 0, 'Expected a nonnegative integer')
export const sha = text => createHash('sha256').update(text).digest('hex')
const dataDir = resolve(import.meta.dirname, '../../evidence/approval')
export const instructions = arm => brief(arm) + `
Commands: node work.mjs put < whole-module (use a shell heredoc), node work.mjs read, node work.mjs check, node work.mjs finish. You have 12 operations including this one and finish, within 420 seconds. Check before submitting. Use no other commands.`

export function endpoints(events) {
  assert.equal(events[0].at, 0)
  assert.equal(events[0].op, 'start')
  const last = events.at(-1)
  const checks = events.filter(e => e.op === 'check')
  const complete = last.op === 'finish' && last.ok && events.length <= 12 && last.at <= 420000
  const first = checks[0]?.submission, final = complete ? last.submission : undefined
  return { last, complete, checks, first, final, keys: new Set([first, final].filter(Boolean)) }
}

function observation(result, count) {
  assert.equal(typeof result.pass, 'boolean')
  for (const key of ['observations','orderAttempts','storedOrders','staleAttempts','pageErrors','pageRequests'])
    natural(result[key])
  if (!result.pass) {
    assert.equal(typeof result.stage, 'string')
    return
  }
  assert.deepEqual(result, { pass: true, observations: count, orderAttempts: 1, storedOrders: 1,
    amountsKrw: [31000], staleAttempts: 0, pageRequests: 0, pageErrors: 0 })
}

export function recount(record) {
  const { events, arm, outcomes, submissions } = record
  const { last, complete, checks, first, final, keys } = endpoints(events)
  assert.equal(record.taskSha256, sha(instructions(arm)))
  const used = new Set()
  let current, bytesWritten = 0, bytesReturned = 0, publicMs = 0, writes = 0
  for (const [i, e] of events.entries()) {
    if (i) assert(events[i-1].at <= e.at && events[i-1].op !== 'finish')
    natural(e.at)
    natural(e.returned)
    assert.equal(typeof e.ok, 'boolean')
    if (e.ok || e.public) {
      assert(['start','read','put','check','finish'].includes(e.op))
      if (e.op === 'start') {
        assert.equal(i, 0)
        assert.equal(e.returned, Buffer.byteLength(instructions(arm)))
      }
      if (e.op === 'check') {
        observation(e.public, 6)
        assert.equal(e.returned, Buffer.byteLength(JSON.stringify(e.public)))
      } else assert.equal(e.public, undefined)
    }
    bytesReturned += e.returned
    if (e.op === 'put' && e.ok) {
      current = e.submission
      assert.equal(typeof submissions[current], 'string')
      assert(e.bytes > 0 && e.bytes <= 16000)
      assert.equal(current, sha(submissions[current]))
      assert.equal(e.bytes, Buffer.byteLength(submissions[current]))
      bytesWritten += e.bytes
      writes++
      used.add(current)
    }
    if (e.op === 'check' || e.op === 'finish') {
      assert.equal(e.submission, current)
      if (e.public) {
        assert.equal(e.ok, e.public.pass)
        natural(e.publicMs)
        publicMs += e.publicMs
      }
    }
  }
  assert.deepEqual(Object.keys(submissions).sort(), [...used].sort())
  assert.deepEqual(Object.keys(outcomes).sort(), [...keys].sort())
  for (const { ms, ...outcome } of Object.values(outcomes)) {
    natural(ms)
    observation(outcome, 19)
  }
  const result = outcomes[final]
  return { complete, first: !!(checks[0]?.ok && outcomes[first]?.pass), final: !!(first && result?.pass),
    stage: result?.stage ?? null, ops: events.length, checks: checks.length, publicFailures: checks.filter(c => !c.ok).length,
    bytesWritten, bytesReturned, writes, elapsedMs: complete ? last.at : 420000, publicMs }
}

const names = ['controller', 'screen'].flatMap(arm => [1,2,3,4].map(n => arm + '-' + n + '.json'))

function input(path) {
  const entry = lstatSync(path)
  assert(entry.isFile() && !(entry.mode & 0o111), 'Expected a regular, non-executable record')
  return readFileSync(path)
}

export function records() {
  const root = join(dataDir, 'runs')
  assert(lstatSync(dataDir).isDirectory() && lstatSync(root).isDirectory())
  assert.deepEqual(readdirSync(root).sort(), names)
  return names.map(name => {
    const raw = input(join(root, name))
    const r = JSON.parse(raw)
    assert.equal(name.split('-')[0], r.arm)
    return { name, r, sha256: sha(raw), metrics: recount(r) }
  })
}

export function summary(all = records()) {
  const product = all[0].r.product
  for (const {r} of all) assert.deepEqual(r.product, product)
  const groups = ['controller','screen'].map(arm => {
    const runs = all.filter(entry => entry.r.arm === arm).map(entry => entry.metrics)
    const values = k => runs.map(r => r[k])
    function median(k) {
      const [, a, b] = values(k).sort((x, y) => x - y)
      return (a + b) / 2
    }
    return { arm, first: values('first').filter(Boolean).length, final: values('final').filter(Boolean).length,
      minMs: Math.min(...values('elapsedMs')), maxMs: Math.max(...values('elapsedMs')),
      median: Object.fromEntries(['elapsedMs','publicMs','bytesReturned','bytesWritten'].map(k => [k,median(k)])) }
  })
  return { product, groups, runs: all.map(({r,...entry}) => entry) }
}

export function check(showSources = false) {
  const all = records()
  const expected = input(join(dataDir, 'summary.json'))
  assert.equal(sha(expected), summarySha256, 'The reviewed summary changed')
  assert.deepEqual(summary(all), JSON.parse(expected), 'Evidence changed. Review the original records.')
  const versions = all.flatMap(({ name, r }) => {
    const { first, final, keys } = endpoints(r.events)
    return Array.from(keys, key => ({ name, key, first: key === first, final: key === final,
      outcome: r.outcomes[key], source: r.submissions[key] }))
  })
  assert.equal(versions.length, 9)
  if (showSources) {
    for (const { source, ...version } of versions) {
      console.log(JSON.stringify(version))
      console.log(source)
    }
  } else console.log(`Checked ${all.length} approval attempts and ${versions.length} graded versions. No participant code executed.`)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [mode] = process.argv.slice(2)
  assert(process.argv.length <= 3 && [undefined, '--check', '--submissions'].includes(mode),
    'Use --check, --submissions or no arguments')
  if (mode) check(mode === '--submissions')
  else console.log(JSON.stringify(summary(), null, 2))
}
