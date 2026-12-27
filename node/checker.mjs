import { viewCases, verifyViews } from './view-cases.mjs'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { engines, manifest } from './cores.mjs'
import { prepare, validate } from './guard.mjs'
import { names, source, verify } from './scenarios.mjs'
import { checkProjection } from './views.mjs'

function requireCases(module, documents) {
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
  const exe = './node_modules/.bin/kkwari'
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
      documents.push([file, validate('scenario', bytes)])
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
        ['faults', JSON.stringify(step.faults ?? {})],
        ...(step.faults?.elapseMs !== undefined
          ? [['faults', JSON.stringify({ elapseMs: step.faults.elapseMs })]]
          : []),
      ]),
    ]),
  )
  const pool = engines({ wasmModule })
  const targets = wasmModule ? ['native', 'wasm'] : ['native']
  const reports = []
  let viewChecks = 0,
    viewError
  try {
    for (const [file, scenario] of documents) {
      const [module, name] = file.split('/')
      const trusted = /^[a-z][a-z0-9]*\/[a-z0-9-]+$/.test(file)
      const repro = file.startsWith('external/')
        ? undefined
        : trusted
          ? exe + ' check ' + module + ' --case ' + name + ' --json'
          : exe + ' check --json'
      let report
      try {
        const result = await verify(pool, scenario, targets)
        report = result.report
        if (report.ok) {
          const diff = await checkProjection(pool, scenario, result.trace, targets)
          if (diff) report = { ...report, ok: false, diff }
        }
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
        viewChecks = await verifyViews(pool, exposures, targets)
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
