// Independently authored assertions about what may leave one task. The
// input, fixture and events come from an existing tiny workflow example.
import { existsSync, readFileSync } from 'node:fs'
import { inputs } from './locations.mjs'
import { active } from './cores.mjs'
import { InvalidDocument, validate, prepare } from './guard.mjs'
import { difference } from './replay.mjs'

function fileFor(module) {
  const file = 'engine/features/' + module + '/views.json'
  const path = inputs() + file
  if (!existsSync(path)) throw new InvalidDocument({ code: 'MISSING_VIEW_EXAMPLE', file, path: '$' })
  return { file, module, bytes: readFileSync(path) }
}
export function examples(...modules) {
  const files = modules.map(fileFor)
  prepare(files.map(({ module, bytes }) => ['view.cases/' + module, bytes]))
  return files.flatMap(({ file, module, bytes }) => {
    try {
      return validate('view.cases/' + module, bytes).map((row, i) => ({ file, i, module, row }))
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

// Optional cells may be missing from a particular row, but the declared
// columns must still match. Report key names only, never the row contents.
function rowDifference({ fields, optional }, row, at) {
  if (!row || typeof row !== 'object' || Array.isArray(row))
    return { path: at, expected: 'row', actual: 'invalid' }
  for (const key of fields)
    if (!Object.hasOwn(row, key) && !optional?.includes(key))
      return { path: at + '.' + key, expected: key, actual: '<missing>' }
  for (const key of Object.keys(row))
    if (!fields.includes(key)) return { path: at + '.' + key, expected: '<missing>', actual: key }
  return null
}

export function viewDifference(expected, { columns, rows, actions }, at) {
  const diff =
    difference(expected.fields, columns.map((c) => c.name), at + '.fields') ??
    difference(expected.actions, actions.map((a) => a.action), at + '.actions')
  if (diff) return diff

  // Omit groups to check only top-level fields and actions. An explicit empty
  // array means no groups may be visible. Check metadata even for empty lists.
  if (expected.groups) {
    const groups = columns.filter((c) => c.unit === 'rows')
    const names = difference(expected.groups.map((g) => g.name), groups.map((g) => g.name), at + '.groups')
    if (names) return names
    for (const [i, { name, fields }] of expected.groups.entries()) {
      const path = at + '.groups.' + name
      if (!Array.isArray(groups[i].columns)) return { path, expected: 'columns', actual: '<missing>' }
      const keys = groups[i].columns.map((c) => c.name)
      for (let j = 0; j < Math.max(fields.length, keys.length); j++) {
        if (fields[j] === keys[j]) continue
        const key = keys[j] && !fields.includes(keys[j]) ? keys[j] : fields[j]
        return { path: path + '[].' + key, expected: fields[j] ?? '<missing>', actual: keys[j] ?? '<missing>' }
      }
    }
  }
  if (expected.fields.length && !rows.length)
    return { path: at + '.fields', expected: 'non-empty rows', actual: 0 }
  for (const [i, row] of rows.entries()) {
    const path = at + '.rows[' + i + ']'
    const mismatch = rowDifference(expected, row, path)
    if (mismatch) return mismatch
    for (const group of expected.groups ?? []) {
      const items = row[group.name]
      const list = path + '.' + group.name
      if (!Array.isArray(items)) return { path: list, expected: 'list', actual: 'invalid' }
      for (const [j, item] of items.entries()) {
        const issue = rowDifference(group, item, list + '[' + j + ']')
        if (issue) return issue
      }
    }
  }
  return null
}

export async function verifyViews(pool, cases, targets) {
  if (!cases.length) return 0
  const { drive } = await import('./views.mjs')
  let runs = 0
  for (const { file, i, module, row, scenario } of cases) {
    let first
    const at = '$[' + i + ']'
    for (const target of targets) {
      let diff
      try {
        const actual = await drive(pool, module, scenario, target, row.grants)
        diff = actual.diff ?? viewDifference(row, actual.views.at(-1), at)
        diff ??= first && difference(first, actual, at)
        first ??= actual
      } catch (e) {
        diff = e.diagnostic ?? { path: at, actual: e.code ?? e.message }
      }
      if (diff) {
        const repro = /^[a-z][a-z0-9]{0,31}$/.test(module) && /^[a-zA-Z0-9_-]{1,64}$/.test(row.case)
          ? './node_modules/.bin/kkwari context ' + module + ' --view --case' +
            (row.case.startsWith('-') ? '=' : ' ') + row.case
          : undefined
        throw new InvalidDocument({
          code: 'VIEW_MISMATCH',
          file,
          target,
          channel: 'web',
          case: row.case,
          step: row.step,
          viewChecks: runs + 1,
          ...diff,
          repro,
        })
      }
      runs++
    }
  }
  return runs
}
