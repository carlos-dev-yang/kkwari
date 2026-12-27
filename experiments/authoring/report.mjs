// Recount the frozen study without executing participants' source or requiring a browser.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { auditCases } from './case-audit.mjs'
import { brief } from './brief.mjs'
import { permissions } from './runner.mjs'

const directory = resolve(import.meta.dirname, '../../evidence/authoring')
const archive = '88c889a94bd2de5fbc05e17453ebbbc46e848162ecc1e73a896721870a360792'
const groups = { policy: ['js', 'kkwari'], feature: ['js', 'kkwari'], ui: ['controller', 'flows', 'screen'] }
const observations = { policy: 15, feature: 18, ui: 9, both: 33 }
const repeats = [1, 2, 3, 4]
const sha = text => createHash('sha256').update(text).digest('hex')
const equalKeys = (obj, names) => assert.deepEqual(Object.keys(obj).sort(), [...names].sort())
const sum = values => values.reduce((n, v) => n + v, 0)
const count = values => values.filter(Boolean).length
const natural = n => assert(Number.isSafeInteger(n) && n >= 0, 'Expected a nonnegative integer')
const parse = path => JSON.parse(readFileSync(path, 'utf8'))

function median(values) {
  const ns = [...values].sort((a, b) => a - b)
  return (ns[(ns.length - 1) >> 1] + ns[ns.length >> 1]) / 2
}

function outcome(value, job) {
  assert.equal(typeof value.pass, 'boolean')
  natural(value.ms)
  if (value.pass) assert.equal(value.observations, observations[job])
  else assert.equal(typeof value.reason, 'string')
}

export function recount(record, job, arm) {
  const { events, outcomes, snapshots, setupMs } = record
  assert.equal(record.job, job)
  assert.equal(record.arm, arm)
  natural(setupMs)
  assert.equal(record.taskSha256, sha(brief(job, arm)), 'Task text drifted')
  assert.equal(record.archiveSha256, arm === 'js' ? null : archive, 'Unexpected study archive')
  assert.equal(events[0].op, 'start')
  assert.equal(events[0].at, 0)
  const last = events.at(-1)
  const checks = events.filter(e => e.op === 'check')
  const writes = new Set()
  const reads = new Set()
  const submitted = new Set()
  const pending = new Map()
  for (const [i, e] of events.entries()) {
    for (const n of [e.at, e.ms, e.returned]) natural(n)
    assert.equal(typeof e.ok, 'boolean')
    if (i) assert(e.at >= events[i - 1].at, 'Out-of-order events')
    if (e.op === 'finish') assert.equal(e, last)
    if (e.op === 'read' && e.ok) {
      for (const path of e.paths) {
        assert(['policy', 'feature', 'ui'].some(t => permissions(t, arm, path)) ||
          (arm === 'kkwari' && /^engine\/features\/booklet\/(?:views|contract)\.json$/.test(path)), 'Unknown read path')
        reads.add(path)
      }
    } else if (e.op === 'put' && e.ok) {
      assert.equal(e.paths.length, 1)
      const [path] = e.paths
      assert(permissions(job, arm, path), 'Write outside the assigned task')
      natural(e.bytes)
      assert(e.bytes <= 16000)
      writes.add(path)
      pending.set(path, e.bytes)
    } else if (e.op === 'check' || e.op === 'finish') {
      const files = snapshots[e.submission]
      assert(files && sha(JSON.stringify(files)) === e.submission, 'Changed submission')
      for (const [file, body] of Object.entries(files)) {
        assert(permissions(job, arm, file) && typeof body === 'string' && Buffer.byteLength(body) <= 16000)
      }
      for (const [file, size] of pending) assert.equal(Buffer.byteLength(files[file]), size, 'Wrong saved size')
      submitted.add(e.submission)
      pending.clear()
    } else assert(!e.ok || (e.op === 'start' && i === 0))
  }
  equalKeys(snapshots, submitted)
  const complete = last.op === 'finish' && events.length <= 20 && last.at <= 420000
  const first = checks[0]?.submission
  const final = complete ? last.submission : null
  equalKeys(outcomes, new Set([first, final].filter(Boolean)))
  for (const result of Object.values(outcomes)) outcome(result, job)
  const metrics = {
    complete, first: checks[0]?.ok === true && !!outcomes[first]?.pass, final: !!(first && outcomes[final]?.pass),
    elapsedMs: complete ? last.at : 420000, ops: events.length, filesRead: reads.size, filesWritten: writes.size,
    bytesReturned: sum(events.map(e => e.returned)),
    bytesWritten: sum(events.filter(e => e.op === 'put' && e.ok).map(e => e.bytes)),
    checks: checks.length, publicFailures: count(checks.map(e => !e.ok)), publicMs: sum(checks.map(e => e.ms)),
    casesFirst: job === 'ui' ? null : !![...writes][0]?.includes('cases/'),
  }
  assert.deepEqual(record.metrics, metrics, 'Stored metrics disagree with the event log')
  return { ...metrics, writes, setupMs, checksAfterFirst: Math.max(0, checks.length - 1),
    gradingMs: sum(Object.values(outcomes).map(o => o.ms)) }
}

function row(job, arm, samples) {
  const values = key => samples.map(s => s[key])
  const final = count(values('final'))
  return {
    job, arm, attempts: samples.length, complete: count(values('complete')), first: count(values('first')), final,
    publicFailures: sum(values('publicFailures')), checksAfterFirst: sum(values('checksAfterFirst')),
    casesFirst: job === 'ui' ? null : count(values('casesFirst')),
    totalElapsedMs: sum(values('elapsedMs')), msPerFinalPass: final ? sum(values('elapsedMs')) / final : null,
    minMs: Math.min(...values('elapsedMs')), maxMs: Math.max(...values('elapsedMs')),
    median: Object.fromEntries(['elapsedMs','setupMs','publicMs','gradingMs','ops','filesRead','filesWritten',
      'bytesReturned','bytesWritten'].map(k => [k, median(values(k))])),
  }
}

function analyze(dir) {
  const logs = new Map()
  const digest = createHash('sha256')
  function take(folder, name) {
    const file = folder + '/' + name + '.json'
    const bytes = readFileSync(join(dir, file))
    digest.update(file + '\0' + sha(bytes) + '\n')
    return JSON.parse(bytes)
  }
  const rows = [], caseAudit = [], costs = []
  for (const [job, arms] of Object.entries(groups)) {
    for (const arm of arms) {
      const samples = repeats.map(n => {
        const name = [job, arm, n].join('-')
        const record = take('runs', name)
        const sample = recount(record, job, arm)
        if (job !== 'ui') sample.audit = auditCases(record)
        logs.set(name, sample)
        return sample
      })
      rows.push(row(job, arm, samples))
      // Keep paired measurements together. Adding group medians can hide the setup cost.
      costs.push({
        job, arm,
        authorMs: median(samples.map(s => s.elapsedMs)),
        withSetupMs: median(samples.map(s => s.setupMs + s.elapsedMs)),
        withSetupAndGradingMs: median(samples.map(s => s.setupMs + s.elapsedMs + s.gradingMs)),
      })
      if (job !== 'ui') caseAudit.push({ job, arm, ...Object.fromEntries(
        Object.keys(samples[0].audit).map(key => [key, sum(samples.map(s => s.audit[key]))])) })
    }
  }
  const pairs = new Map()
  for (const arm of groups.policy) {
    for (const n of repeats) {
      const name = arm + '-' + n
      const result = take('merges', name)
      const policy = logs.get('policy-' + name), feature = logs.get('feature-' + name)
      const overlap = [...policy.writes].filter(f => feature.writes.has(f))
      assert.equal(result.arm, arm)
      assert.equal(result.complete, policy.complete && feature.complete)
      assert.deepEqual(result.conflicts, overlap)
      if (result.complete && !overlap.length) outcome(result, 'both')
      else assert.equal(result.pass, false)
      pairs.set(name, result)
    }
  }
  for (const [folder, map] of [['runs', logs], ['merges', pairs]]) {
    assert.deepEqual(readdirSync(join(dir, folder)).sort(), [...map.keys()].map(k => k + '.json').sort())
  }
  const summary = { archiveSha256: archive, recordsSha256: digest.digest('hex'), observationsPerPass: observations, rows, caseAudit,
    merges: groups.policy.map(arm => {
      const group = [...pairs.values()].filter(v => v.arm === arm)
      return { arm, attempts: group.length, withConflict: count(group.map(v => v.conflicts.length)),
        passed: count(group.map(v => v.pass)), totalMs: sum(group.map(v => v.ms ?? 0)) }
    }) }
  return { summary, costs }
}

export function summarize(dir = directory) {
  return analyze(dir).summary
}

export function costMedians(dir = directory) {
  const { summary, costs } = analyze(dir)
  assert.deepEqual(summary, parse(join(dir, 'summary.json')), 'Evidence changed. Review the raw records.')
  return costs
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2]
  assert(process.argv.length <= 3, 'Use --check, --costs or no arguments')
  if (mode === '--check' || mode === '--costs') {
    const costs = costMedians()
    if (mode === '--costs') console.log(JSON.stringify(costs, null, 2))
    else console.log('Checked 28 submissions and 8 paired integrations. No participant code executed.')
  } else {
    assert.equal(process.argv.length, 2, 'Use --check, --costs or no arguments')
    console.log(JSON.stringify(summarize(), null, 2))
  }
}
