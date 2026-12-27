import { application } from './locations.mjs'
import { viewCases, verifyViews } from './view-cases.mjs'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { engines, manifest, root } from './cores.mjs'
import { prepare, validate } from './guard.mjs'
import { names, source, verify } from './scenarios.mjs'

// Review inputs are independent of the implementation. Pin their Rust-
// normalized content, not formatting or a digest of the engine's answers.
const approved = root + 'tests/fixtures/reviewed.json'
const reviewed = !application && existsSync(approved) ? JSON.parse(readFileSync(approved, 'utf8')) : {}
export function requireCases(module, documents) {
  if (Object.hasOwn(reviewed, module)) {
    for (const [name, expected] of Object.entries(reviewed[module])) {
      const file = 'acceptance/' + module + '/' + name
      const input = documents.find(([key]) => key === file)?.[1]
      const fingerprint = input && createHash('sha256').update(JSON.stringify(input)).digest('hex')
      if (fingerprint !== expected)
        throw Object.assign(new Error('ORACLE_CHANGED'), {
          diagnostic: {
            code: 'ORACLE_CHANGED',
            path: 'tests/' + file + '.json',
            expected: 'reviewed case',
            actual: input ? 'changed' : 'missing',
          },
        })
    }
  }
  const cases = documents.filter(([k]) => k.startsWith(module + '/')).map(([, v]) => v)
  const steps = cases.flatMap((s) => s.steps)
  const spec = manifest.commands.filter((c) => c.module === module)
  const missing = []
  if (cases.length < 2) missing.push('two examples')
  if (!cases.some((s) => s.expect.code || s.steps.some((st) => st.reject)))
    missing.push('a refusal or failure code')
  for (const key of Object.keys(manifest.modules[module].output.properties)) {
    if (
      !cases.some(
        (s) =>
          Object.hasOwn(s.expect, key) || s.steps.some((st) => st.expect && Object.hasOwn(st.expect, key)),
      )
    ) {
      missing.push('output value ' + key)
    }
  }
  for (const cmd of spec) {
    if (cmd.requestSchema && !cases.some((s) => s.expect.requests?.some((r) => r.action === cmd.action))) {
      missing.push('request arguments for ' + cmd.action)
    }
    if (!steps.some((st) => st.action === cmd.action && !st.reject)) missing.push('accepted ' + cmd.action)
    if (
      cmd.access === 'write' &&
      !cases.some(
        (s) =>
          s.steps.some((st) => st.action === cmd.action && st.faults?.drop === true) &&
          s.expect.effects.includes(cmd.recover),
      )
    ) {
      missing.push('lost reply for ' + cmd.action + ' followed by ' + cmd.recover)
    }
  }
  if (missing.length)
    throw Object.assign(new Error('MISSING_EXAMPLE'), {
      diagnostic: {
        code: 'MISSING_EXAMPLE',
        path: 'engine/features/' + module + '/cases',
        expected: missing,
      },
    })
}

function outside(dir) {
  const files = readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && f.name.endsWith('.json'))
    .map((f) => f.name)
    .sort()
  if (!files.length) throw Object.assign(new Error('EMPTY_SUITE'), { code: 'EMPTY_SUITE' })
  return files.map((name) => ['external/' + name, readFileSync(resolve(dir, name))])
}
export async function check(id, one, wasmModule, against) {
  const exe = application ? './node_modules/.bin/kkwari' : './kkwari'
  const modules = Object.keys(manifest.modules)
  if (id && (modules.length !== 1 || modules[0] !== id))
    throw new Error('Build changed. Retry the same check.')
  const selected = one ? names().filter((s) => s === id + '/' + one) : names()
  if (!selected.length && one) throw Object.assign(new Error('UNKNOWN_CASE'), { code: 'UNKNOWN_CASE' })
  const documents = []
  const raw = selected.map((file) => [file, source(file)])
  if (against) raw.push(...outside(against))
  prepare(raw.map(([, bytes]) => ['scenario', bytes]))
  for (const [file, bytes] of raw) {
    try {
      documents.push([file, validate('scenario', bytes, 'native')])
    } catch (e) {
      if (e.diagnostic) e.diagnostic = { ...e.diagnostic, file }
      throw e
    }
  }
  if (!one) for (const module of modules) requireCases(module, documents)
  const exposures = viewCases(modules, documents, one)
  prepare(
    documents.flatMap(([, s]) => [
      ['scenario', JSON.stringify(s)],
      ['initial', JSON.stringify(s.initial ?? {})],
      ['scope', JSON.stringify(s.scope)],
      ...(s.expect.requests ?? []).map(({ action, input }) => ['effect', JSON.stringify({ action, input })]),
      ...s.steps.flatMap((step) => [
        ['command', JSON.stringify({ action: step.action, input: step.input ?? {} })],
        ['faults', JSON.stringify(step.faults ?? {})],
        ...(step.faults?.elapseMs !== undefined
          ? [['faults', JSON.stringify({ elapseMs: step.faults.elapseMs })]]
          : []),
      ]),
    ]),
  )
  const pool = engines({ wasmModule })
  const reports = []
  let viewChecks = 0,
    viewError
  try {
    for (const [file, scenario] of documents) {
      const [module, name] = file.split('/')
      const trusted = /^[a-z][a-z0-9]*\/[a-z0-9-]+$/.test(file)
      const short = id ? ' ' + id : ' all'
      const repro = file.startsWith('external/')
        ? undefined
        : file.startsWith('acceptance/') && /^acceptance\/[a-z0-9]+\/[a-z0-9-]+$/.test(file)
          ? './kkwari local' + short + ' verify ' + file + ' --json'
          : trusted
            ? exe + ' check ' + module + ' --case ' + name + ' --json'
            : exe + ' check --json'
      let report
      try {
        const result = await verify(pool, scenario, wasmModule ? ['native', 'wasm'] : ['native'])
        report = result.report
      } catch (e) {
        report = {
          ok: false,
          runs: 0,
          effects: [],
          phases: [],
          error: e.diagnostic ?? { code: e.code ?? 'FAILED' },
        }
      }
      reports.push({
        ...report,
        file,
        ...(!report.ok
          ? {
              repro,
              ...(file.startsWith('external/')
                ? { reproArgs: [exe, 'check', ...(id ? [id] : []), '--against', against, '--json'] }
                : {}),
            }
          : {}),
      })
      if (!report.ok) break
    }
    if (reports.every((r) => r.ok)) {
      try {
        viewChecks = await verifyViews(pool, exposures, wasmModule ? ['native', 'wasm'] : ['native'])
      } catch (e) {
        if (!e.diagnostic) throw e
        viewError = e.diagnostic
        viewChecks = viewError.viewChecks ?? 0
      }
    }
  } finally {
    pool.close()
  }
  const ok = !viewError && reports.every((r) => r.ok)
  return {
    ok,
    modules,
    viewChecks,
    ...(viewError ? { error: viewError } : {}),
    commands: manifest.commands.length,
    cases: reports.length,
    runs: reports.reduce((n, r) => n + r.runs, 0),
    effects: reports.reduce((n, r) => n + r.effects.length, 0),
    reports,
  }
}
