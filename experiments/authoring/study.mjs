import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { archiveName } from '../../scripts/framework/release.mjs'
import { observe } from './observer.mjs'
import { permissions } from './runner.mjs'
import { brief } from './brief.mjs'

const here = import.meta.dirname
const root = resolve(here, '../..')
const archive = join(root, 'dist/framework', archiveName)
const sha = data => createHash('sha256').update(data).digest('hex')
const read = name => readFileSync(name, 'utf8')
const cli = './node_modules/.bin/kkwari'
function run(cwd, tool, ...args) {
  return execFileSync(tool, args, { cwd, encoding:'utf8', stdio:['ignore','pipe','pipe'], timeout:180000 })
}
function json(file, data) { writeFileSync(file, JSON.stringify(data) + '\n') }
function prepare(job, arm, warm) {
  const start = Date.now()
  const task = brief(job, arm)
  const app = mkdtempSync(join(tmpdir(), 'kkwari-trial-'))
  const path = file => join(app, file)
  try {
    json(path('package.json'), { name: 'studio', private: true, type: 'module' })
    mkdirSync(path('dist'))
    writeFileSync(path('dist/index.html'), '<!doctype html><meta charset=utf-8><section><output></output><button>Clear</button></section>')
    const reference = join(root, 'examples/quickstart/booklet')
    if (arm === 'js') {
      copyFileSync(join(here,'booklet.mjs'), path('booklet.mjs'))
      cpSync(join(reference,'cases'), path('cases/booklet'), { recursive:true })
      if (warm) run(app, process.execPath, join(here,'js-check.mjs'), 'booklet')
    } else {
      run(app, 'npm', 'install', '--offline', '--ignore-scripts', '--no-fund', '--no-audit', archive)
      run(app, cli, 'init')
      if (job === 'ui') {
        run(app, cli, 'new', 'meter')
        run(app, cli, 'build', '--brief')
        writeFileSync(path('panel.mjs'), 'export function mount(source, root) {}\n')
      } else {
        cpSync(reference, path('engine/features/booklet'), {recursive:true})
        if (warm) run(app, cli, 'check', '--brief')
      }
    }
    const setup = { job, arm, setupMs: Date.now() - start, taskSha256: sha(task),
      archiveSha256: arm === 'js' ? null : sha(readFileSync(archive)) }
    writeFileSync(path('work.mjs'), "import { operate } from " + JSON.stringify(new URL('./runner.mjs',import.meta.url).href) + "\noperate(process.argv.slice(2))\n")
    json(path('setup.json'), setup)
    return app
  } catch (error) {
    rmSync(app,{recursive:true,force:true})
    throw error
  }
}

function inspectCases(dir, job, arm) {
  const cases = arm === 'js' ? 'cases' : 'engine/features'
  const id = job === 'policy' ? 'booklet' : 'parcel'
  const folder = join(dir, cases, id, ...(arm === 'js' ? [] : ['cases']))
  const examples = readdirSync(folder).filter(f => f.endsWith('.json')).map(f => JSON.parse(read(join(folder,f))))
  assert(examples.length >= 2, 'Need two cases')
  const steps = examples.flatMap(item => item.steps)
  const afterGood = (matches) => examples.some(({ steps }) => steps.some((step, index) =>
    step.reject === 'INVALID_INPUT' && index > 0 && !steps[index - 1].reject && matches(step.input, steps[index - 1].input)))
  if (job === 'policy') {
    for (const pages of [24,25])
      assert(steps.some(s => !s.reject && s.input.pages === pages), 'Missing threshold example ' + pages)
    assert(afterGood((input, prev) => prev.pages === 44 && input.pages === 45), 'Missing 44 then refused 45')
  } else {
    for (const wrap of [true,false])
      assert(steps.some(s => !s.reject && s.input.wrap === wrap), 'Missing parcel example')
    assert(afterGood(input => typeof input.wrap === 'boolean' && input.copies > (input.wrap ? 36 : 48) &&
      input.copies <= 200), 'No oversized shipment after success')
    if (arm === 'kkwari') {
      const views = JSON.parse(read(join(dir, cases, id, 'views.json')))
      assert(views.some(v => v.scope === 'public' && v.fields.includes('boxes') &&
        v.fields.includes('unused') && v.actions.includes('parcel.pack')), 'Check the parcel projection')
    }
  }
}

function redact(error, dir) {
  const text = error.stdout || error.stderr || error.message || ''
  try {
    const info = JSON.parse(text).error
    if (info?.code) return [info.code,info.path].filter(Boolean).join(' ')
  } catch {}
  return String(text).replaceAll(dir,'APP').replaceAll(root,'REPO').split('\n').filter(s => s.trim())[0]?.slice(0,170)
}

async function evaluate(dir, job, arm, files) {
  const start = Date.now()
  try {
    for (const [file, text] of Object.entries(files)) {
      assert((job === 'both' ? ['policy','feature'] : [job]).some(task => permissions(task,arm,file)) && typeof text === 'string' && Buffer.byteLength(text) <= 16000)
      const path = join(dir,file)
      mkdirSync(dirname(path), {recursive:true})
      writeFileSync(path,text)
    }
    if (job !== 'ui') {
      for (const task of job === 'both' ? ['policy','feature'] : [job]) inspectCases(dir, task, arm)
      if (arm !== 'js') {
        const report = JSON.parse(run(dir,cli,'build','--brief'))
        assert(report.ok && report.viewChecks > 0)
      } else {
        const modules = job === 'policy' ? ['booklet'] : ['booklet','parcel']
        run(dir,process.execPath,join(here,'js-check.mjs'),...modules)
        for (const id of modules) copyFileSync(join(dir,id + '.mjs'), join(dir,'dist',id + '.mjs'))
      }
    } else copyFileSync(join(dir,'panel.mjs'),join(dir,'dist/panel.mjs'))
    let observations = 0
    for (const task of job === 'both' ? ['policy','feature'] : [job])
      observations += (await observe(dir,task,arm,true)).observations
    return { pass:true, observations, ms:Date.now() - start }
  } catch (error) {
    return { pass:false, reason:redact(error,dir), ms:Date.now() - start }
  }
}

async function grade(app) {
  const setup = JSON.parse(read(join(app,'setup.json')))
  const events = read(join(app,'attempts.jsonl')).trim().split('\n').map(JSON.parse)
  const { job,arm } = setup
  assert.equal(events[0].op, 'start')
  assert(events.every((e,i) => i === 0 || events[i-1].at <= e.at), 'Non-monotonic trial')
  assert.equal(setup.taskSha256,sha(brief(job,arm)))
  const checks = events.filter(e => e.op === 'check')
  const last = events.at(-1)
  const complete = last?.op === 'finish' && events.length <= 20 && last.at - events[0].at <= 420000
  const snapshots = {}
  for (const event of events) {
    if (event.source) {
      event.submission = sha(JSON.stringify(event.source))
      snapshots[event.submission] = event.source
      delete event.source
    }
  }
  const first = checks[0]?.submission
  const final = complete ? last.submission : null
  const outcomes = {}
  for (const key of new Set([first,final].filter(Boolean))) {
    const clean = prepare(job,arm,false)
    try {
      assert.equal(JSON.parse(read(join(clean,'setup.json'))).archiveSha256,setup.archiveSha256)
      outcomes[key] = await evaluate(clean,job,arm,snapshots[key])
    } finally {
      rmSync(clean,{recursive:true,force:true,maxRetries:3})
    }
  }
  const selected = op => events.filter(e => e.op === op && e.ok)
  const distinct = op => new Set(selected(op).flatMap(e => e.paths ?? [])).size
  const sum = (entries, key) => entries.reduce((a,e) => a + (e[key] ?? 0),0)
  const metrics = {
    complete, first: checks[0]?.ok === true && !!outcomes[first]?.pass, final: !!(first && outcomes[final]?.pass),
    elapsedMs: complete ? last.at - events[0].at : 420000,
    ops:events.length, filesRead:distinct('read'), filesWritten:distinct('put'),
    bytesReturned:sum(events,'returned'), bytesWritten:sum(events,'bytes'),
    checks:checks.length, publicFailures:checks.filter(e => !e.ok).length, publicMs:sum(checks,'ms'),
    casesFirst: job === 'ui' ? null : !!selected('put')[0]?.paths?.[0].includes('cases/'),
  }
  const offset = events[0].at
  for (const event of events) event.at -= offset
  return { ...setup, metrics, events, outcomes, snapshots }
}

// The two independent changes target distinct files. No automatic conflict resolution.
export async function combine(policy, feature, supplement) {
  const pair = [policy,feature].map(file => JSON.parse(read(file)))
  const arm = pair[0].arm
  assert.deepEqual(pair.map(item => item.job), ['policy', 'feature'])
  assert.equal(pair[1].arm,arm)
  const paths = pair.map(r => new Set(r.events.filter(e => e.op === 'put' && e.ok).flatMap(e => e.paths)))
  const conflicts = [...paths[0]].filter(p => paths[1].has(p))
  const complete = pair.every(record => record.metrics.complete)
  if (conflicts.length || !complete) return { arm,complete,conflicts,pass:false }
  const changes = pair.map(record => {
    const key = record.events.at(-1).submission
    assert.equal(sha(JSON.stringify(record.snapshots[key])),key)
    return Object.fromEntries(Object.entries(record.snapshots[key]).filter(([file]) =>
      record.events.some(e => e.op === 'put' && e.ok && e.paths.includes(file))))
  })
  const app = prepare('feature',arm,false)
  try {
    const result = { arm, complete, conflicts, ...await evaluate(app,'both',arm,Object.assign({},...changes)) }
    if (result.pass && supplement) result.additional = await supplement(app, arm)
    return result
  } finally {
    rmSync(app,{recursive:true,force:true,maxRetries:3})
  }
}

export async function replay(file) {
  const record = JSON.parse(read(file))
  const { job,arm } = record
  assert.equal(sha(brief(job,arm)),record.taskSha256)
  const results = []
  for (const [key, expected] of Object.entries(record.outcomes)) {
    assert.equal(key,sha(JSON.stringify(record.snapshots[key])))
    const app = prepare(job,arm,false)
    try {
      const result = await evaluate(app,job,arm,record.snapshots[key])
      assert.equal(result.pass, expected.pass, file + ' ' + result.reason)
      assert.equal(result.observations, expected.observations)
      results.push({ pass:result.pass, observations:result.observations })
    } finally { rmSync(app,{recursive:true,force:true,maxRetries:3}) }
  }
  return { job,arm,results }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode,arg,arm] = process.argv.slice(2)
  if (mode === 'prepare') console.log(prepare(arg,arm,true))
  else if (mode === 'grade') console.log(JSON.stringify(await grade(resolve(arg))))
  else if (mode === 'combine') console.log(JSON.stringify(await combine(resolve(arg), resolve(arm))))
  else if (mode === 'replay') console.log(JSON.stringify(await replay(resolve(arg))))
  else throw Error('Expected prepare JOB ARM, grade DIR, combine POLICY FEATURE or replay FILE')
}
