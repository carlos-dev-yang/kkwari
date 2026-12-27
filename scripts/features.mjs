// Templates come from the installed CLI. All application inputs stay in the project.
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { root as installation } from '../node/locations.mjs'

const command = './node_modules/.bin/kkwari'
const base = 'engine/features/'
export const failure = (code, detail = {}) => {
  throw Object.assign(new Error(code), { diagnostic: { code, ...detail } })
}
export const moduleId = (id) => {
  if (
    typeof id !== 'string' ||
    !/^[a-z][a-z0-9]{0,31}$/.test(id) ||
    id === 'all' ||
    readFileSync(installation + 'engine/compiler/keywords.txt', 'utf8')
      .split(/\s+/)
      .includes(id)
  ) {
    failure('INVALID_MODULE', { expected: '[a-z][a-z0-9]{0,31}' })
  }
  return base + id + '/'
}

export function create(id, api, root) {
  const dir = moduleId(id)
  if (lstatSync(root + dir.slice(0, -1), { throwIfNoEntry: false })) failure('MODULE_EXISTS', { path: dir })
  const from = api ? 'scripts/template-api' : 'scripts/template'
  const paths = [
    'contract.json',
    'mod.rs',
    'views.json',
    ...(api ? ['fixture.json', 'cases/read.json'] : ['cases/add.json']),
    'cases/reject.json',
  ]
  // Rust action variants use the module's capitalized name followed by the command ID.
  const variant = id[0].toUpperCase() + id.slice(1)
  const contents = paths.map((path) => readFileSync(installation + from + '/' + path, 'utf8')
    .replaceAll('__feature__', id).replaceAll('__Feature__', variant))
  const staging = mkdtempSync(root + base + '.feature-')
  try {
    mkdirSync(staging + '/cases')
    paths.forEach((path, i) => writeFileSync(staging + '/' + path, contents[i], { flag: 'wx' }))
    renameSync(staging, root + dir.slice(0, -1))
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
  return { ok: true, module: id, created: paths.map((p) => dir + p), next: command + ' check ' + id }
}

function caseCheck(id, file) {
  const name = file?.slice(0, -'.json'.length)
  if (!name) return {}
  // Case names come from disk. Keep shell syntax and leading dashes in a single argument.
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(name))
    return { oneArgs: [command, 'check', id, '--case=' + name, '--json'] }
  return { one: command + ' check ' + id + ' --case ' + name + ' --json' }
}

export function context(id, example, view, root) {
  const dir = moduleId(id)
  // Context is explicitly available while sources are broken. Check the
  // directory chain and selected files without invoking Cargo or following
  // links to an unrelated project, case directory or device.
  const inspect = (path) => lstatSync(root + path, { throwIfNoEntry: false })
  const directories = ['engine', 'engine/features', dir.slice(0, -1), dir + 'cases']
  for (const path of directories) {
    const source = inspect(path)
    if (source && !source.isDirectory()) failure('INVALID_SOURCE_PATH', { file: path })
  }
  const fileText = (path) => {
    if (!inspect(path)?.isFile()) failure('INVALID_SOURCE_PATH', { file: path })
    return readFileSync(root + path, 'utf8')
  }
  if (!existsSync(root + dir + 'contract.json')) failure('UNKNOWN_MODULE', { path: dir })
  const entries = readdirSync(root + dir)
    .filter(
      (f) =>
        f.endsWith('.rs') ||
        f === 'fixture.mjs' ||
        f === 'fixture.json' ||
        f === 'contract.json' ||
        f === 'views.json',
    )
    .sort()
  const examples = existsSync(root + dir + 'cases')
    ? readdirSync(root + dir + 'cases')
        .filter((f) => f.endsWith('.json'))
        .sort()
    : []
  if (example && !examples.includes(example + '.json')) failure('UNKNOWN_CASE', { path: dir + 'cases' })
  const selected = example ? [example + '.json'] : examples.slice(0, 1)
  if (view) {
    // Editing is possible even when the Rust tree cannot build. This is the
    // byte-preserving source, never a validated or executable declaration.
    const paths = [
      dir + 'contract.json',
      ...selected.map((x) => dir + 'cases/' + x),
      dir + 'views.json',
    ]
    const sources = Object.fromEntries(
      paths.filter((file) => existsSync(root + file)).map((file) => [file, fileText(file)]),
    )
    return {
      ok: true,
      module: id,
      validated: false,
      sources,
      check: command + ' check ' + id + ' --brief',
      ...caseCheck(id, selected[0]),
    }
  }
  const materials = [
    'contract.json',
    'mod.rs',
    ...(entries.includes('views.json') ? ['views.json'] : []),
    ...(entries.includes('rules.rs') ? ['rules.rs'] : []),
    ...(entries.includes('fixture.json') ? ['fixture.json'] : []),
    ...selected.map((x) => 'cases/' + x),
  ]
  const sources = Object.fromEntries(
    materials.filter((p) => existsSync(root + dir + p)).map((p) => [p, fileText(dir + p)]),
  )
  return {
    ok: true,
    module: id,
    path: dir,
    files: entries,
    cases: examples,
    edit: 'Change workflow rules in this directory. Start with independent expected results in cases/. Keep permissions, validated effects, typed output and view rules in contract.json. Implement Handler in mod.rs. No clock, I/O or UI inside State. Map public GETs in engine/reads.json and configure sessions in engine/host.json. Declared imports expose only engine/features/<id>/rules.rs through linked::<id>. Run ' + command + ' check --brief after changing shared rules.',
    examples:
      'At least two. Cover every command, each output value and each service request with input and afterMs. Include refusal or failure, plus a lost reply and automatic lookup per write.',
    check: command + ' check ' + id + ' --json',
    ...caseCheck(id, selected[0]),
    release: command + ' build',
    sourceBytes: Object.values(sources).reduce((n, s) => n + Buffer.byteLength(s), 0),
    sources,
  }
}
