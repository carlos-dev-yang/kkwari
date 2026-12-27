// Explicitly invoked local reproducibility run. Every benchmark runs alone,
// with its own clean copy for source changes. Keep prior review data intact.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { root } from '../node/paths.mjs'
import { ms, round, machine } from './stats.mjs'
const steps = {
  quality: ['scripts/quality.mjs'],
  streamChecks: ['scripts/stream-quality.mjs'],
  streamBrowser: ['tests/realtime/browser.mjs'],
  streamRoom: ['tests/realtime/room.mjs'],
  streamCut: ['tests/realtime/cut.mjs'],
  streamBlackout: ['tests/realtime/liveness.mjs'],
  streamPropagation: ['scripts/bench-realtime.mjs'],
  streamRender: ['scripts/bench-realtime-web.mjs'],
  folioChecks: ['scripts/folio-quality.mjs'],
  folioLedger: ['tests/folio/ledger.mjs'],
  folioCompetition: ['tests/folio/competition.mjs'],
  folioDelivery: ['tests/folio/policy.mjs'],
  folioPaths: ['tests/folio/equivalence.mjs'],
  folioBrowser: ['tests/folio/browser.mjs'],
  folioTouch: ['tests/folio/touch.mjs'],
  folioWorkers: ['tests/folio/workers.mjs'],
  folioTabs: ['tests/folio/tabs.mjs'],
  folioClock: ['tests/folio/timer.mjs'],
  folioTour: ['tests/folio/tour.mjs', '--elapsed'],
  folioCost: ['scripts/bench-folio.mjs'],
  folioRender: ['scripts/bench-folio-web.mjs'],
  controller: ['scripts/compare-views.mjs'],
  controllerBrowser: ['tests/controller-browser.mjs'],
  controllerPolicy: ['scripts/probe-controller.mjs'],
  studio: ['tests/studio-browser.mjs'],
  publication: ['tests/publication-browser.mjs'],
  publicReaders: ['tests/reader-browser.mjs'],
  webmcp: ['tests/webmcp.mjs'],
  deployment: ['tests/deployment.mjs'],
  publicationCost: ['scripts/bench-publication.mjs'],
  releaseBuild: ['scripts/bench-release.mjs'],
  studioPerformance: ['scripts/bench-studio.mjs'],
  switching: ['scripts/build-cost.mjs'],
  scenarios: ['kkwari', 'verify', '--json'],
  matrix: ['scripts/matrix.mjs'],
  validation: ['scripts/validation.mjs'],
  mutations: ['scripts/mutate.mjs'],
  service: ['scripts/probe-api.mjs'],
  scaffold: ['scripts/probe-new.mjs'],
  packages: ['tests/packages.mjs'],
  runtime: ['scripts/bench.mjs'],
  browser: ['scripts/bench-web.mjs'],
  scale: ['scripts/scale.mjs'],
  measure: ['scripts/measure.mjs'],
}
if (process.argv[2] === '--check') {
  const here = resolve(root, process.argv[3] ?? 'evidence/streams')
  let saved
  const source = fingerprint()
  const errors = []
  try {
    saved = JSON.parse(readFileSync(resolve(here, 'index.json')))
  } catch {}
  if (saved?.ok !== true || !saved?.steps) errors.push('INVALID_INDEX')
  else if (source !== saved.source) errors.push('SOURCE_CHANGED')
  const names = saved?.steps ? Object.keys(steps) : []
  for (const name of names) {
    const step = saved.steps[name]
    if (!step || step.file !== name + '.json') {
      errors.push('MISSING_STEP ' + name)
      continue
    }
    try {
      const bytes = readFileSync(resolve(here, step.file))
      const actual = createHash('sha256').update(bytes).digest('hex')
      if (step.sha256 !== actual || JSON.parse(bytes).ok === false) errors.push('CHANGED_REPORT ' + name)
    } catch {
      errors.push('INVALID_REPORT ' + name)
    }
  }
  console.log(JSON.stringify({ ok: errors.length === 0, source, reports: names.length, errors }))
  process.exitCode = errors.length ? 1 : 0
} else collect()

function collect() {
  const selected = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(steps)
  if (selected.some((s) => !Object.hasOwn(steps, s)))
    throw Error('Unknown result name. Use ' + Object.keys(steps).join(', '))
  const dir = root + 'dist/evidence/'
  mkdirSync(dir, { recursive: true })
  return run(selected, dir)
}
function fingerprint() {
  const hash = createHash('sha256')
  function add(path) {
    if (statSync(root + path).isDirectory()) {
      for (const name of readdirSync(root + path).sort()) {
        if (!name.startsWith('.') && name !== '__pycache__') add(path + '/' + name)
      }
    } else
      hash
        .update(path)
        .update('\0')
        .update(readFileSync(root + path))
        .update('\0')
  }
  for (const path of [
    'Cargo.toml',
    'Cargo.lock',
    'package.json',
    'package-lock.json',
    'publication',
    'studio',
    'kkwari',
    'engine',
    'adapters',
    'backend',
    'runtime',
    'server',
    'web',
    'examples',
    'node',
    'scenarios',
    'tests',
    'scripts',
  ])
    add(path)
  return hash.digest('hex')
}
function run(selected, dir) {
  const index = { started: new Date(), machine: machine(), source: fingerprint(), steps: {} }
  for (const key of selected) {
    const before = ms()
    console.error('Running', key)
    const raw = execFileSync(process.execPath, steps[key], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 48 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const data = JSON.parse(raw)
    if (data.ok === false) throw Error(key + ' failed')
    const file = key + '.json'
    const content = JSON.stringify(data, null, 2) + '\n'
    writeFileSync(dir + file, content)
    index.steps[key] = {
      file,
      ms: round(ms() - before),
      sha256: createHash('sha256').update(content).digest('hex'),
    }
    console.error('Saved', file, index.steps[key].ms + ' ms')
  }
  if (index.source !== fingerprint())
    throw Error('Source changed during verification. Re-run to collect a consistent result.')
  index.finished = new Date()
  index.ok = true
  writeFileSync(dir + 'index.json', JSON.stringify(index, null, 2) + '\n')
  console.log('Results in dist/evidence/')
}
