// Diagnostic baseline only. Report gaps, never require an unsafe use to pass.
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { compose, remoteChannel, viewProtocol } from '../../runtime/controller.mjs'

const cases = {
  exactField: 'const amount: number | undefined = total.getSnapshot()',
  nestedField: 'c.select(s => s.shop?.rows[0]?.products?.[0]?.canAdd)',
  badSlot: 'c.select(s => s.shopp)',
  badField: 'c.select(s => s.shop?.rows[0]?.ttoalKrw)',
  internal: 'c.select(s => s.shop?.rows[0]?.nextReference)',
  wrongBinding: "await openApp({shop: signal => openTask({ signal, base: '/live', transport: 'ws' })})",
  asyncSelect: 'c.select(async s => s.shop?.busy)',
  asyncWatch: 'total.watch(async n => { await Promise.resolve(n) })',
}
function typeAudit() {
  const file = fileURLToPath(new URL('./controller-example.mts', import.meta.url))
  const setup = [
    "import { openApp, openTask } from '#kkwari-interface'",
    "const { controller: c } = await openApp({shop: signal => openTask({ signal, base: '/shop', transport: 'ws' })})",
    'const total = c.select(s => s.shop?.rows[0]?.totalKrw)',
  ]
  const source = [...setup, ...Object.values(cases)].join('\n')
  const options = {
    strict: true,
    noUncheckedIndexedAccess: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    lib: ['lib.es2023.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
  }
  const host = ts.createCompilerHost(options)
  const read = host.readFile.bind(host)
  host.readFile = (name) => (name === file ? source : read(name))
  const program = ts.createProgram([file], options, host)
  const results = Object.fromEntries(Object.keys(cases).map((key) => [key, []]))
  for (const d of ts.getPreEmitDiagnostics(program)) {
    const line =
      d.file === program.getSourceFile(file) && d.file
        ? d.file.getLineAndCharacterOfPosition(d.start).line
        : -1
    const key = Object.keys(cases)[line - setup.length]
    if (!key) throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n'))
    results[key].push('TS' + d.code)
  }
  return { version: ts.version, diagnostics: results }
}

// Isolate the controller from real I/O. Try returning a valid view without publishing
// any shared state. Measure whether the channel can serve an isolated query.
async function controllerAudit() {
  const view = (n) => ({
    protocol: viewProtocol,
    lang: 'ko',
    revision: String(n),
    columns: [],
    busy: false,
    rows: [{ totalKrw: n }],
    actions: [{ action: 'sample.read', access: 'read' }],
  })
  const gate = Promise.withResolvers()
  const shop = remoteChannel(view(1), () => gate.promise)
  const live = remoteChannel(view(1), async () => view(2))
  const { controller: c, close } = compose({ shop: shop.controller, live: live.controller })
  const read = (s) => s.shop?.rows[0]
  const asyncValue = c.select(async (s) => read(s)).getSnapshot() instanceof Promise
  let row = 0,
    object = 0
  const offRow = c.select(read).watch(() => row++)
  const offObject = c.select((s) => ({ amount: read(s)?.totalKrw })).watch(() => object++)
  for (let n = 2; n <= 101; n++) live.update(view(n))
  offRow()
  offObject()
  const observations = []
  const off = shop.controller.watch((s) => observations.push([s.busy, s.actions.length]))
  const offer = c.getSnapshot().shop.actions[0]
  const attempt = (controller) =>
    controller.send(offer).then(
      () => 'ok',
      (e) => e.code ?? String(e),
    )
  const first = attempt(c)
  const viaApp = attempt(c)
  const viaTask = attempt(shop.controller)
  gate.resolve(view(1))
  const calls = { first: await first, viaApp: await viaApp, viaTask: await viaTask }
  off()
  close()
  shop.end()
  live.end()
  return { asyncValue, notificationsIncludingInitial: { row, object }, observations, calls }
}

console.log(JSON.stringify({ types: typeAudit(), controller: await controllerAudit() }, null, 2))
