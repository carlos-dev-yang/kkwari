// Independently authored assertions about what may leave one task. The
// input, fixture and events come from an existing tiny workflow example.
import { existsSync, readFileSync } from 'node:fs'
import { inputs, application } from './locations.mjs'
import { active } from './cores.mjs'
import { InvalidDocument, validate, prepare } from './guard.mjs'
import { difference } from './lab.mjs'

function filesFor(module) {
  const root = inputs()
  const primary = 'engine/features/' + module + '/views.json'
  const files = application ? [primary] : ['tests/controller/' + module + '.json', primary]
  const found = files.filter((f) => existsSync(root + f))
  if (!found.length) throw new InvalidDocument({ code: 'MISSING_VIEW_EXAMPLE', file: primary, path: '$' })
  return found.map((file) => ({ file, module, bytes: readFileSync(root + file) }))
}
export function examples(...modules) {
  const files = modules.flatMap(filesFor)
  prepare(files.map(({ module, bytes }) => ['view.cases/' + module, bytes]))
  return files.flatMap(({ file, module, bytes }) => {
    try {
      return validate('view.cases/' + module, bytes, 'native').map((row, i) => ({ file, i, module, row }))
    } catch (e) {
      if (e.diagnostic) e.diagnostic.file = file
      throw e
    }
  })
}

export function viewCases(modules, documents, one) {
  const cases = new Map(documents)
  const authored = examples(...modules)
  const result = []
  for (const example of authored) {
    const { module, file, i, row } = example
    if (one && one !== row.case) continue
    const scenario = cases.get(module + '/' + row.case)
    if (!scenario || scenario.steps.length < row.step)
      throw new InvalidDocument({
        code: 'UNKNOWN_VIEW_STEP',
        file,
        path: '$[' + i + '].' + (!scenario ? 'case' : 'step'),
      })
    const profile = scenario.profile ?? active
    result.push({
      ...example,
      scenario: {
        ...scenario,
        scope: row.scope,
        profile: row.readOnly ? { ...profile, writes: false } : profile,
        steps: scenario.steps.slice(0, row.step),
      },
    })
  }
  prepare(result.map(({ row }) => ['scope', JSON.stringify(row.scope)]))
  return result
}

export async function verifyViews(pool, cases, targets, channels = ['web']) {
  if (!cases.length) return 0
  const { drive } = await import('./views.mjs')
  let runs = 0
  for (const { file, i, module, row, scenario } of cases) {
    let first
    const at = '$[' + i + ']'
    for (const target of targets)
      for (const channel of channels) {
        let diff
        try {
          const actual = await drive(pool, module, scenario, target, channel, row.grants)
          const last = actual.views?.at(-1)
          diff =
            actual.diff ??
            difference(
              row.fields,
              last.columns.map((c) => c.name),
              at + '.fields',
            ) ??
            difference(
              row.actions,
              last.actions.map((a) => a.action),
              at + '.actions',
            ) ??
            (row.fields.length && !last.rows.length
              ? { path: at + '.fields', expected: 'non-empty rows', actual: 0 }
              : null)
          if (!diff)
            for (const values of last.rows) {
              diff = difference([...row.fields].sort(), Object.keys(values).sort(), at + '.fields')
              if (diff) break
            }
          diff ??= first && difference(first, actual, at)
          first ??= actual
        } catch (e) {
          diff = e.diagnostic ?? { path: at, actual: e.code ?? e.message }
        }
        if (diff)
          throw new InvalidDocument({
            code: 'VIEW_MISMATCH',
            file,
            target,
            channel,
            case: row.case,
            step: row.step,
            viewChecks: runs + 1,
            ...diff,
            repro: './kkwari view ' + module + ' --describe --case ' + row.case,
          })
        runs++
      }
  }
  return runs
}
