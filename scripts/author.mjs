// All authoring commands work in a clean tree without dist, Node packages,
// a browser or a wasm32 toolchain. "pack" additionally compiles a wasm32 client.
import { existsSync } from 'node:fs'
import { context, create } from './features.mjs'
import { compile, failure, moduleId } from './compile.mjs'
import { parseArgs } from 'node:util'
import { root } from '../node/paths.mjs'

const started = performance.now()
const elapsed = () => Math.round(performance.now() - started)
const brief = process.argv.includes('--brief')
const json = process.argv.includes('--json') || brief
async function main() {
  const {
    positionals: [cmd, id, ...rest],
    values,
  } = parseArgs({
    allowPositionals: true,
    options: {
      api: { type: 'boolean' },
      view: { type: 'boolean' },
      json: { type: 'boolean' },
      brief: { type: 'boolean' },
      against: { type: 'string' },
      case: { type: 'string' },
    },
  })
  if (rest.length || (values.case && (!id || !['check', 'context'].includes(cmd))))
    failure('INVALID_ARGUMENT')
  if (values.against !== undefined && (!values.against || cmd !== 'check' || values.case !== undefined))
    failure('INVALID_ARGUMENT')
  if (values.view && cmd !== 'context') failure('INVALID_ARGUMENT')
  if (values.api && cmd !== 'new') failure('INVALID_ARGUMENT')
  if (cmd === 'pack') {
    moduleId(id)
    compile(id, started)
    const { pack } = await import('./pack.mjs')
    return pack(id)
  }
  if (cmd === 'new') return create(id, values.api)
  if (cmd === 'context') return context(id, values.case, values.view)
  // A module stays runnable on its own. At integration, compile the actual
  // publication plan before running even the first fixture. Never duplicate
  // the allowed field list or infer the readers from the module name.
  const linked = !id && ['site.json', 'pages', 'reads'].some((p) => existsSync(root + 'publication/' + p))
  const built = compile(id, started, { publication: linked })
  let publication
  if (linked) {
    const { compilePlan } = await import('../publication/plan.mjs')
    const plan = compilePlan()
    publication = Object.entries(plan.reads).map(([id, { module, action, contract, fields }]) => ({
      file: 'publication/reads/' + id + '.json',
      module,
      action,
      contract,
      fields,
      pages: Object.values(plan.pages)
        .filter((p) => p.read === id)
        .map((p) => p.path),
    }))
  }
  const { check } = await import('../node/checker.mjs')
  const result = await check(id, values.case, undefined, values.against)
  return { ...result, ...built, publication, validationMs: elapsed() - built.buildMs }
}

let report
try {
  report = await main()
} catch (e) {
  report = {
    ok: false,
    cases: 0,
    runs: 0,
    effects: 0,
    error: e.diagnostic ?? { code: e.code ?? 'FAILED', detail: e.message?.slice(0, 300) },
  }
}
if (process.argv[2] !== 'context') report.elapsedMs = elapsed()
if (!report.ok) process.exitCode = 1
if (brief && process.argv[2] === 'check') {
  const { ok, cases, runs, elapsedMs, reports } = report
  const first = reports?.find((item) => !item.ok)
  const cause = report.error ?? first?.diff ?? first?.error ?? first?.mismatches?.[0]?.diff
  const selection = process.argv[3]
  const retry = selection && /^[a-z][a-z0-9]*$/.test(selection) ? ' ' + selection : ''
  report = {
    ok,
    cases,
    runs,
    ...(report.viewChecks !== undefined ? { viewChecks: report.viewChecks } : {}),
    ...(report.publication ? { publicReads: report.publication.length } : {}),
    elapsedMs,
    ...(!ok
      ? {
          error: cause ?? { code: 'CHECK_FAILED' },
          case: first?.file,
          ...(first?.reproArgs
            ? { reproArgs: first.reproArgs }
            : { repro: first?.repro ?? './kkwari check' + retry + ' --json' }),
        }
      : {}),
  }
}
if (json || process.argv[2] !== 'check') console.log(JSON.stringify(report))
else {
  if (report.reports)
    for (const item of report.reports)
      console.log((item.ok ? 'PASS ' : 'FAIL ') + item.file + ' · ' + item.phases.join(' → '))
  if (report.ok)
    console.log(
      report.cases + ' cases · ' + report.runs + ' comparisons · native · ' + report.elapsedMs + ' ms',
    )
  else console.error(JSON.stringify(report.error ?? report.reports?.find((r) => !r.ok)))
}
