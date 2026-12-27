// Small authoring contexts. Read the Rust-validated projection, never the
// service reply, grants from the command line, or an earlier dist tree.
import { parseArgs } from 'node:util'
import { dirname, resolve, relative } from 'node:path'
import { statSync } from 'node:fs'
import { root } from '../../node/paths.mjs'
import { contracts, failure } from '../compile.mjs'

const started = performance.now()
const flags = () => ({ elapsedMs: Math.round(performance.now() - started) })

function projected(mod, column, fields, required) {
  const [group, leaf] = column.path.split('[].')
  const pieces = group.split('.')
  let type = { properties: { ...mod.output.properties, ...mod.review.properties } }
  for (const p of pieces) type = type.properties[p]
  if (leaf) {
    type = type.items
    for (const p of leaf.split('.')) type = type.properties[p]
  }
  const list = !!(leaf && mod.view.groups?.length)
  const top = list ? pieces.at(-1) : column.path.split('.').at(-1)
  const name = list ? top + '.' + leaf.split('.').at(-1) : top
  const optional = fields[top].optional || (column.grant !== 'public' && column.grant !== required)
  return { name, type, grant: column.grant, unit: column.unit, label: column.ko, list, optional }
}

const composeHint = './kkwari ui --compose shop.totalKrw live.revenueKrw'
function setup(screen, slots = [screen]) {
  return [
    "import { startKkwari, readers } from './kkwari.js'",
    'const life = new AbortController()',
    "const app = await startKkwari('" + screen + "', {",
    "  observe(e) { if (e.type === 'terminal') { life.abort(); document.body.replaceChildren() } },",
    '})',
    'const { ' + slots.join(', ') + ' } = readers(app.controller)',
  ].join('\n')
}

// Keep the SDK's exact input contract through the JS wrapper. A plain
// object annotation only checks extra properties on fresh object literals.
function inputDocs(shape, schema, optional = false, indent = '') {
  const keys = Object.keys(schema.properties).map((key) => JSON.stringify(key)).join(' | ') || 'never'
  const extra = (id) => id + ' extends unknown ? Exclude<keyof ' + id + ', ' + keys + '> : never'
  // Preserve a union before checking its keys. With a plain optional
  // parameter TS may first collapse a wider member to its common shape.
  if (optional) return [
    indent + ' * @template {[input?: { ' + shape + ' }]} T',
    indent + ' * @param {T & [input?: Record<T[0] extends infer I ? ' + extra('I') + ' : never, never>]} args',
  ]
  return [
    ' * @template {{ ' + shape + ' }} T',
    ' * @param {T & Record<' + extra('T') + ', never>} input',
  ]
}

async function projection(slot, key, catalog) {
  // Import inside the CLI diagnostic boundary, including registration errors.
  const { checkPanel, sessionFor, tasks } = await import('./registration.mjs')
  if (!Object.hasOwn(tasks, slot)) failure('UNKNOWN_SLOT', { slots: Object.keys(tasks) })
  const id = tasks[slot]
  catalog ??= contracts([id])
  const mod = catalog.modules[id]
  const prefix = id + '.'
  const header = { slot, module: id, version: mod.version }
  const commands = catalog.commands.filter((c) => c.module === id && c.scopes.includes('review'))
  const { readGrant: required } = sessionFor(id, catalog)
  const api = await import('./types.mjs')
  const binding = api.taskContract(slot, catalog)
  checkPanel(slot, binding.fields)
  const page = { fields: Object.keys(binding.fields), repeated: binding.repeated }
  const mutate = Object.keys(binding.access).map((k) => prefix + k)
  const active = new Set(binding.permitted)
  const query = commands.filter((c) => c.query && Object.hasOwn(binding.queries, api.queryNames[c.action]))
    .map((c) => c.action)
  if (key === undefined) return {
    ...header, fields: page.fields, mutate, query,
    usage: '실제 허용 여부는 화면의 mutate로 확인한다. 단독 예제는 문서당 하나. 조합 예시 ' +
      './kkwari ui --compose ' + page.fields.slice(0, 2).map((field) => slot + '.' + field).join(' '),
  }
  const columns = (source, fields) => mod.view.columns
    .filter((c) => active.has(c.grant) && source(c.path.split('.')[0]))
    .map((c) => projected(mod, c, fields, required))
  const command = commands.find((c) => c.action === key)
  if (command && (mutate.includes(key) || query.includes(key))) {
    const { action, inputSchema: input, access, grant = 'public' } = command
    const common = { ...header, action, input, access, grant }
    if (command.query) {
      const name = api.queryNames[action]
      const page = binding.queries[name]
      const shape = page.input.join('; ')
      return { ...common, kind: 'query', fields: columns((source) => source === command.query, page.fields),
        methods: 'load, attach', body: [
          '/** @param {AbortSignal} signal',
          ...inputDocs(shape, input, true),
          ' */',
          'export function load(signal, ...args) {',
          '  return app.controller.query.' + name + '(args[0], { signal })',
          '}',
          '/** @param {(page: Awaited<ReturnType<typeof load>> | undefined) => void} draw',
          ' * @param {(error: unknown) => void} failed */',
          'export function attach(draw, failed) {',
          '  /** @type {AbortController | undefined} */',
          '  let pending',
          '  function detach() { pending?.abort(); draw(undefined) }',
          '  /**',
          ...inputDocs(shape, input, true, '  '),
          '   */',
          '  async function show(...args) {',
          '    detach()',
          '    if (life.signal.aborted) return',
          '    const request = new AbortController()',
          '    pending = request',
          '    const { signal } = request',
          '    const cancel = () => request.abort()',
          "    life.signal.addEventListener('abort', cancel)",
          '    try {',
          '      const page = await load(signal, args[0])',
          '      if (!signal.aborted) draw(page)',
          '    } catch (error) {',
          '      if (!signal.aborted) failed(error)',
          '    } finally {',
          "      life.signal.removeEventListener('abort', cancel)",
          '      if (pending === request) pending = undefined',
          '    }',
          '  }',
          '  return { show, detach }',
          '}',
        ],
        usage: 'attach(draw, failed)의 show()로 시작하고 다음은 show({cursor})를 쓴다. 닫을 때 detach()로 취소한다. draw(undefined)는 비운다.',
      }
    }
    const name = action.slice(prefix.length)
    const shape = binding.inputs[name]?.join('; ')
    return { ...common, kind: 'mutate', methods: 'attach', body: [
      '/** @param {HTMLButtonElement} button',
      ...(shape ? inputDocs(shape, input) : []),
      " * @param {(answer: Promise<import('./kkwari.js').Receipt>) => void} submitted */",
      'export function attach(button, ' + (shape ? 'input, ' : '') + 'submitted) {',
      '  const detach = ' + slot + '.view.watch(shown => {',
      '    const run = shown && shown.mutate.' + name,
      '    button.disabled = !run',
      '    button.onclick = run ? () => submitted(run(' + (shape ? 'input' : '') + ')) : null',
      '  }, life)',
      '  return () => { detach(); button.onclick = null; button.disabled = true }',
      '}',
    ], usage: '표시한 버튼만 연결한다. submitted에서 회신 코드와 Promise 거부를 확인한다. 화면 분리 때 반환된 함수를 호출한다.' }
  }
  const [field, cell] = key.split('.')
  if (page.fields.includes(field)) {
    const roots = new Set(catalog.commands.filter((c) => c.module === id).map((c) => c.query))
    const fields = columns((source) => !roots.has(source), binding.fields)
      .filter((f) => f.name === key || f.name.startsWith(key + '.'))
    if (fields.length) {
      const reader = slot + '.' + (binding.repeated ? 'rows' : field)
      const selected = cell || (page.repeated && field)
      const select = selected ? '?.map(item => item.' + selected + ')' : ''
      const display = binding.repeated || fields[0].list ? 'JSON.stringify(value' + select + ") ?? ''" : "String(value ?? '')"
      return { ...header, kind: 'reader', fields, methods: 'read, attach', body: [
        'export const read = () => ' + reader + '.getSnapshot()' + select,
        '/** @param {HTMLOutputElement} output */',
        'export function attach(output) {',
        '  const detach = ' + reader + '.watch(value => {',
        '    output.value = ' + display,
        '  }, life)',
        "  return () => { detach(); output.value = '' }",
        '}',
      ], usage: '표시 전이나 열이 없을 때는 비운다. 화면 분리 때 attach가 반환한 함수를 호출한다.' }
    }
  }
  failure('UNKNOWN_MEMBER', { slot, retry: './kkwari ui ' + slot })
}

// Use the same member body for a standalone example and a composition.
// Emit just the code requested, never a second copy of all fragments.
export async function describe(slot, key, catalog) {
  const { body, methods, ...info } = await projection(slot, key, catalog)
  if (!body) return info
  return { ...info, example: [setup(slot), ...body].join('\n'), combine: './kkwari ui --compose ' + slot + '.' + key }
}

export async function compose(members, catalog) {
  const { roomSlots: room, tasks } = await import('./registration.mjs')
  if (!members.length || members.some((member) => !/^[^.]+\..+$/.test(member)))
    failure('INVALID_ARGUMENT', { retry: composeHint })
  const slots = new Set(members.map((member) => member.split('.', 1)[0]))
  for (const slot of slots) if (!Object.hasOwn(tasks, slot)) failure('UNKNOWN_SLOT', { slots: Object.keys(tasks) })
  if (slots.size > 1 && ![...slots].every((slot) => room.includes(slot)))
    failure('INCOMPATIBLE_SLOTS', { room, detail: '서로 다른 슬롯을 한 문서에서 열 수 있는 조합은 room에 한정됩니다.' })
  const screen = slots.size === 1 ? [...slots][0] : 'room'
  catalog ??= contracts([...slots].map((slot) => tasks[slot]))
  const lines = [setup(screen, [...slots])]
  const names = new Set()
  for (const member of members) {
    const [slot, ...path] = member.split('.')
    const { body, methods } = await projection(slot, path.join('.'), catalog)
    const name = member.replaceAll('.', '_')
    if (names.has(name)) failure('DUPLICATE_MEMBER', { member })
    names.add(name)
    lines.push(
      'export const ' + name + ' = (() => {',
      ...body.map((line) => '  ' + line.replace(/^export /, '')),
      '  return { ' + methods + ' }',
      '})()',
    )
  }
  return {
    screen, exports: [...names], example: lines.join('\n'),
    usage: '시작은 문서당 한 번이다. 분리 시 attach가 반환한 함수를 호출하고 조회는 반환 객체의 detach()로 취소한다.',
  }
}

// Resolve SDK identity via the actual signature, including renamed imports.
// Only count unconditional top-level starts in this document's modules.
// Conditional boot code and events still have the runtime's owner check.
function checkOwner(ts, program, entry, sdk, paths) {
  const checker = program.getTypeChecker()
  const seen = new Set()
  let started = false
  function visit(source) {
    if (!source || source.isDeclarationFile || seen.has(source)) return
    seen.add(source)
    for (const stmt of source.statements) {
      if (!(ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt)) ||
          !stmt.moduleSpecifier || stmt.importClause?.isTypeOnly || stmt.isTypeOnly) continue
      const names = (stmt.importClause?.namedBindings ?? stmt.exportClause)?.elements
      if (!stmt.importClause?.name && names?.length && names.every((name) => name.isTypeOnly)) continue
      const symbol = checker.getSymbolAtLocation(stmt.moduleSpecifier)
      visit(symbol?.declarations?.find(ts.isSourceFile))
    }
    function inspect(node) {
      // No inference about callbacks, control flow or short circuiting.
      if (ts.isFunctionLike(node) || ts.isClassLike(node) || ts.isCatchClause(node) ||
          ts.isIfStatement(node) || ts.isSwitchStatement(node) || ts.isConditionalExpression(node) ||
          ts.isIterationStatement(node, false)) return
      if (ts.isBinaryExpression(node) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken,
        ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind)) return inspect(node.left)
      ts.forEachChild(node, inspect)
      if (!ts.isCallExpression(node)) return
      const declaration = checker.getResolvedSignature(node)?.declaration
      if (declaration?.getSourceFile().fileName !== sdk || declaration.name?.getText() !== 'startKkwari') return
      if (started) {
        const at = source.getLineAndCharacterOfPosition(node.getStart())
        failure('DUPLICATE_OWNER', {
          file: paths.get(source.fileName) ?? relative(root, source.fileName), line: at.line + 1, column: at.character + 1,
          detail: "한 문서에서는 startKkwari를 한 번 호출하세요. 주문·차트·피드는 startKkwari('room')과 같은 controller를 씁니다.",
          retry: composeHint,
        })
      }
      started = true
    }
    inspect(source)
  }
  visit(program.getSourceFile(entry))
}

// Single examples use only the selected Rust contracts. A concrete consumer
// must use a current SDK, including when it changes during type checking.
function checkSDK(verifyDeclarations, program) {
  try {
    verifyDeclarations(program?.getSourceFile(root + 'client/contracts.mts')?.text)
  } catch {
    failure('STALE_TYPES', { retry: 'npm run generate:types:client' })
  }
}

// A batch shares parsing and the SDK type graph. Each entry is a separate
// candidate document. Never evaluate, emit or serve the candidate.
export async function checkSources(files) {
  const { verifyDeclarations } = await import('./types.mjs')
  checkSDK(verifyDeclarations)
  const paths = new Map()
  for (const file of files) {
    const entry = resolve(file)
    if (!/\.(?:[cm]?[jt]s|[jt]sx)$/.test(entry) || !statSync(entry, { throwIfNoEntry: false })?.isFile())
      failure('INVALID_SOURCE', { file })
    paths.set(entry, file)
  }
  const entries = [...paths.keys()]
  const entriesSDK = new Set(
    entries.flatMap((file) => ['kkwari.js', 'relay.js'].map((name) => resolve(dirname(file), name))),
  )
  const isSDK = (text, from) => text.startsWith('.') && entriesSDK.has(resolve(dirname(from), text))
  const sdk = root + 'client/sdk.d.mts'
  const ts = (await import('typescript')).default
  const options = {
    allowJs: true, checkJs: true, noEmit: true, strict: true, noUncheckedIndexedAccess: true,
    allowImportingTsExtensions: true, jsx: ts.JsxEmit.ReactJSX, types: [],
    lib: ['lib.es2023.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext,
  }
  const host = ts.createCompilerHost(options)
  host.resolveModuleNameLiterals = (literals, from) => literals.map(({ text }) =>
    isSDK(text, from)
      ? { resolvedModule: { resolvedFileName: sdk, extension: ts.Extension.Dmts } }
      : ts.resolveModuleName(text, from, options, host))
  const program = ts.createProgram(entries, options, host)
  const errors = ts.getPreEmitDiagnostics(program).filter((d) => d.category === ts.DiagnosticCategory.Error)
  checkSDK(verifyDeclarations, program)
  if (!errors.length) {
    for (const entry of entries) checkOwner(ts, program, entry, sdk, paths)
    return { file: files[0], errors: 0 }
  }
  const d = errors[0]
  const start = d.file?.getLineAndCharacterOfPosition(d.start ?? 0)
  const path = d.file?.fileName
  const duplicate = d.code === 2300 && d.file?.statements.some((node) =>
    ts.isImportDeclaration(node) && isSDK(node.moduleSpecifier.text, path) &&
    node.getStart() <= d.start && d.start < node.end)
  failure('TS' + d.code, {
    file: paths.get(path) ?? (path && relative(root, path)),
    line: start && start.line + 1, column: start && start.character + 1, errors: errors.length,
    detail: ts.flattenDiagnosticMessageText(d.messageText, '\n').slice(0, 500),
    ...(duplicate ? { retry: composeHint } : {}),
  })
}

if (process.argv[2] === 'ui') try {
  const { positionals, values } = parseArgs({
    args: process.argv.slice(3), allowPositionals: true,
    options: { check: { type: 'string', multiple: true }, compose: { type: 'boolean', multiple: true } },
  })
  if ((values.check && (values.check.length !== 1 || values.compose || positionals.length)) ||
      (values.compose && values.compose.length !== 1) ||
      (!values.check && !values.compose && ![1, 2].includes(positionals.length)))
    failure('INVALID_ARGUMENT')
  const data = values.check ? await checkSources(values.check)
    : values.compose ? await compose(positionals) : await describe(...positionals)
  console.log(JSON.stringify({ ok: true, ...data, ...flags() }))
} catch (e) {
  const error = e.diagnostic ?? (e.code === 'ERR_MODULE_NOT_FOUND'
    ? { code: e.code, retry: 'npm ci' }
    : { code: e.code ?? 'UI_CHECK_FAILED', detail: e.message.slice(0, 260) })
  console.log(JSON.stringify({ ok: false, error, ...flags() }))
  process.exitCode = 1
}
