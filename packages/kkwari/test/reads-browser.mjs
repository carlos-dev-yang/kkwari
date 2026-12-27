// node packages/kkwari/test/reads-browser.mjs [archive] [chromium,webkit]
// All app imports come from the freshly installed example. An independent
// HTTP peer exercises broken responses and the three transports together.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launch } from '../../../scripts/browser.mjs'
import { block } from '../../../scripts/framework/guides.mjs'

const repo = resolve(import.meta.dirname, '../../..')
const tar = resolve(process.argv[2] ?? join(repo, 'dist/framework/kkwari-0.4.0.tgz'))
const work = mkdtempSync(join(tmpdir(), 'kkwari rest browser '))
const app = join(work, 'inventory')
const file = (name) => join(app, name)
const read = (name) => readFileSync(file(name), 'utf8')
const write = (name, value) => writeFileSync(file(name), typeof value === 'string' ? value : JSON.stringify(value))
const run = (cmd, args) => execFileSync(cmd, args, { cwd: app, encoding: 'utf8', timeout: 210000 })
function cli(args, failure) {
  const result = spawnSync(file('node_modules/.bin/kkwari'), args.split(' '), {
    cwd: app, encoding: 'utf8', timeout: 210000,
  })
  assert.ifError(result.error)
  const why = args + '\n' + result.stdout.slice(0, 1800) + '\n' + result.stderr
  assert.equal(result.status, failure ? 1 : 0, why)
  const report = JSON.parse(result.stdout)
  assert.equal(report.ok, !failure, why)
  if (failure) {
    assert.equal(report.error.code, failure, why)
    assert.deepEqual([report.cases, report.runs, report.effects], [0, 0, 0])
  }
  return report
}

function install() {
  for (const name of ['app.mjs', 'catalog.mjs', 'index.html', 'package.json', 'server.mjs', 'style.css'])
    cpSync(join(repo, 'examples/rest', name), file(name))
  run('npm', ['install', '--save-dev', '--offline', '--ignore-scripts', '--no-fund', '--no-audit', tar])
  assert.deepEqual(Object.keys(JSON.parse(read('package-lock.json')).packages), ['', 'node_modules/kkwari'])
  cli('init')
  cpSync(join(repo, 'examples/rest/stock'), file('engine/features/stock'), { recursive: true })
  const source = readFileSync(join(repo, 'examples/rest/reads.json'), 'utf8')
  for (const lang of ['', '.ko']) {
    const guide = join(repo, 'docs/framework/rest' + lang + '.md')
    assert.deepEqual(JSON.parse(block(guide, 'json', '"routes"')), JSON.parse(source))
  }
  const invalid = JSON.parse(source)
  invalid.routes[0].query.term = 'include_held'
  write('engine/reads.json', invalid)
  cli('check stock --brief', 'DUPLICATE_PARAMETER')
  delete invalid.routes[0].query.term
  invalid.routes[0].query.title = 'q'
  write('engine/reads.json', invalid)
  cli('check stock --brief', 'MISSING_FIELD')
  write('engine/reads.json', source)
  const verified = cli('check stock --brief')
  assert.deepEqual([verified.cases, verified.runs, verified.viewChecks], [3, 9, 2])
  const built = cli('build --brief')
  assert.deepEqual([built.runs, built.viewChecks, built.requiresEndpoint], [18, 4, false])
  write('check.mts', `
    import { startKkwari } from './dist/kkwari/index.mjs'
    const { controller } = await startKkwari()
    // @ts-expect-error public GET targets are fixed by the compiled map
    await startKkwari({ endpoint:'/elsewhere' })
    // @ts-expect-error no caller-defined map or callback
    await startKkwari({ reads: {} })
    const action = controller.getSnapshot().stock?.actions[0]
    if (action) {
      const receipt = await controller.send(action, { title: 'Kraft' })
      // @ts-expect-error supplying request arguments directly bypasses the command
      await controller.send(action, { term:'Kraft', includeHeld:true, limit:1 })
      const row = receipt.rows[0]
      if (row) {
        const count: number = row.available
        // @ts-expect-error service-only columns are absent
        row.held
      }
    }
  `)
  run(process.execPath, [
    join(repo, 'node_modules/typescript/bin/tsc'), '--noEmit', '--strict', '--noUncheckedIndexedAccess',
    '--target', 'ES2023', '--module', 'NodeNext', '--typeRoots', file('types'), 'check.mts',
  ])
  return { checkMs: verified.elapsedMs, wasm: built.wasmBytes }
}

// The existing collection endpoint returns a bare array. A page still
// supplies only an item ID. Rust owns the filter values and the row check.
function collection() {
  cli('new tray --api')
  const dir = 'engine/features/tray/'
  const spec = JSON.parse(read(dir + 'contract.json'))
  spec.types.Batch = { records: { items: 'Item', max: 1 } }
  spec.commands[0].reply = 'Batch'
  spec.commands[0].request = { itemId: 'id', offset: [0, 50], showAll: 'bool', 'cursor?': 'id' }
  write(dir + 'contract.json', spec)
  write(dir + 'cases/read.json', {
    name: 'One record from the first page', scope: 'public',
    steps: [{ action: 'tray.read', input: { itemId: 'ink' } }],
    expect: {
      phases: ['blank', 'reading', 'ready'], effects: ['tray.read'],
      requests: [{ action: 'tray.read', input: { itemId: 'ink', offset: 0, showAll: false }, afterMs: 0 }],
      trayItem: { itemId: 'ink', available: 42 }, actions: ['tray.read'],
    },
  })
  write(dir + 'fixture.json', [{
    action: 'tray.read', input: { itemId: 'ink', offset: 0, showAll: false },
    data: { records: [{ itemId: 'ink', available: 42 }] },
  }])
  write(dir + 'mod.rs', read(dir + 'mod.rs')
    .replace('Request::Read { item_id }', 'Request::Read { item_id, offset: 0, show_all: false, cursor: None }')
    .replace('Ok(Reply::Read(row)) if effect.input["itemId"] == row.item_id',
      'Ok(Reply::Read(batch)) if batch.records.len() == 1 && effect.input["itemId"] == batch.records[0].item_id')
    .replace('self.item = Some(row);', 'self.item = batch.records.into_iter().next();'))
  const settings = JSON.parse(read('engine/reads.json'))
  settings.routes.push({
    module: 'tray', action: 'tray.read', path: '/inventory/',
    query: { itemId: 'sku', offset: 'start', showAll: 'all', cursor: 'next' }, reply: { records: '$' },
  })
  write('engine/reads.json', settings)
}

function mixed() {
  collection()
  cli('new depot --api')
  cli('new spare --api')
  cli('new meter')
  write('engine/features/depot/views.json', [
    { case: 'read', step: 1, scope: 'review', grants: [], fields: ['itemId', 'available'], actions: ['depot.read'] },
  ])
  write('engine/host.json', {
    version: 1, session: '/who', effects: '/hosted', modules: { depot: { scope: 'review', grants: [] } },
  })
  const result = cli('build --brief')
  assert.equal(result.requiresEndpoint, true)
  assert.deepEqual(result.hosted, ['depot'])
}

const originOf = (server) => 'http://127.0.0.1:' + server.address().port
const paper = '한지 + A&B / ?#%'
const path = '/catalog/paper.json?include_held=true&limit=1&q='
const request = path + '%ED%95%9C%EC%A7%80+%2B+A%26B+%2F+%3F%23%25'
async function pageAt(browser, origin, errors) {
  const page = await browser.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.context().addCookies([{ name: 'signed', value: 'yes', url: origin }])
  await page.goto(origin)
  return page
}

async function example(browser, server, errors) {
  const sent = []
  let downloads = 0
  function inspect(req) {
    if (req.url.endsWith('/engine.wasm')) downloads++
    if (req.url.startsWith('/catalog/')) sent.push([req.method, req.url, req.headers.cookie])
  }
  server.prependListener('request', inspect)
  const page = await pageAt(browser, originOf(server), errors)
  const button = page.getByRole('button', { name: 'Check stock' })
  await button.click()
  await page.getByText('42 sheets').waitFor()
  assert.equal(await page.locator('#status').innerText(), paper)
  assert.deepEqual(await page.evaluate(async () => {
    const { controller } = await (await import('/app.mjs')).ready
    const { rows, actions } = controller.getSnapshot().stock
    return [rows, actions.map((offer) => offer.action)]
  }), [[{ title: paper, available: 42 }], ['inventory.lookup']])
  assert.equal(page.workers().length, 1)
  assert.equal(downloads, 1)
  await page.selectOption('select', 'Vellum')
  await button.click()
  await page.getByText('0 sheets').waitFor()
  await page.selectOption('select', 'Kraft')
  await button.click()
  await page.getByText(/inconsistent stock/).waitFor()
  assert.equal(await page.locator('output').textContent(), '')
  assert.equal(await button.isEnabled(), true)
  assert.deepEqual(sent, [request, path + 'Vellum', path + 'Kraft'].map((url) => ['GET', url, undefined]))
  const startup = await page.evaluate(async () => {
    const { default: binding } = await import('/dist/kkwari/binding.mjs')
    const attempt = (packet) => new Promise((resolve, reject) => {
      const worker = new Worker('/dist/kkwari/worker.mjs', { type: 'module' })
      worker.onmessage = ({ data }) => {
        worker.terminate()
        resolve(data.code)
      }
      worker.onerror = reject
      worker.postMessage(packet)
    })
    return Promise.all([
      attempt({ options: { endpoint: '/other' }, buildId: binding.buildId }),
      attempt({ options: { reads: {} }, buildId: binding.buildId }),
      attempt({ options: {}, buildId: '0'.repeat(64) }),
      attempt({ options: {}, wasmSha256: binding.wasmSha256 }),
    ])
  })
  assert.deepEqual(startup, ['INVALID_INPUT', 'INVALID_INPUT', 'INCOMPATIBLE', 'INCOMPATIBLE'])
  assert.equal(downloads, 1)
  assert.equal(sent.length, 3)
  await page.close()
  server.removeListener('request', inspect)
}

async function incoming({ promise }) {
  let timeout
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(Error('Missing HTTP request')), 8000)
    })])
  } finally {
    clearTimeout(timeout)
  }
}

// No fixture or controller supplies facts to the browser. This HTTP peer
// independently records which transport each real Worker used.
async function boundary(browser, errors) {
  let answer, batch, hold, downloads = 0
  const gets = [], lists = [], posts = [], sessions = [], unknown = []
  const good = '{"item":{"name":"A+B","on_hand":12,"on_hold":3},"supplier":"North"}'
  const server = createServer(async (req, res) => {
    if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<link rel="icon" href="data:,">')
    if (/^\/dist\/kkwari\/(?:runtime\/|adapters\/)?[a-z-]+\.(mjs|wasm)$/.test(req.url)) {
      const wasm = req.url.endsWith('.wasm')
      if (wasm) downloads++
      return res.writeHead(200, { 'Content-Type': wasm ? 'application/wasm' : 'text/javascript' })
        .end(readFileSync(file(req.url)))
    }
    const session = req.headers['x-kkwari-session']
    const record = [req.method, req.url, req.headers.cookie, session]
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/who') {
      sessions.push(record)
      return res.end('{"protocol":"kkwari.session/1","id":"first","actor":"sam","permissions":{"depot":[]}}')
    }
    if (req.url === '/hosted' || req.url === '/effect') {
      let body = ''
      for await (const chunk of req) body += chunk
      posts.push([...record, body])
      if (hold) return hold.resolve(res)
      return res.end('{"kind":"fact","api":1,"data":{"itemId":"ink","available":22}}')
    }
    if (req.url.startsWith('/catalog/')) {
      gets.push([...record, req.headers.referer])
      return answer(res)
    }
    if (req.url.startsWith('/inventory/')) {
      lists.push(record)
      return res.end(batch)
    }
    unknown.push(req.url)
    res.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = originOf(server)
  async function open() {
    const page = await pageAt(browser, origin, errors)
    const result = await page.evaluate(async () => {
      const { startKkwari } = await import('/dist/kkwari/index.mjs')
      globalThis.code = (err) => err.code
      const options = { endpoint: '/effect' }
      const rejected = await Promise.all([{}, { ...options, reads: {} }, { ...options, path: '/fake' }]
        .map((option) => startKkwari(option).catch(code)))
      globalThis.app = await startKkwari(options)
      globalThis.c = app.controller
      globalThis.offer = (name) => c.getSnapshot()[name].actions[0]
      globalThis.read = () => c.send(offer('stock'), { title: 'A+B' })
      return [rejected, app.actor, Object.keys(c.getSnapshot()).sort()]
    })
    assert.deepEqual(result, [
      ['INVALID_INPUT', 'INVALID_INPUT', 'INVALID_INPUT'], 'sam', ['depot', 'meter', 'spare', 'stock', 'tray'],
    ])
    return page
  }
  try {
    const page = await open()
    assert.equal(downloads, 1)
    assert.equal(page.workers().length, 1)
    assert.deepEqual(await page.evaluate(async () => {
      const rejected = []
      for (const input of [{ title: true }, { title: 'one', limit: 2 }, { term: 'A+B' }, {}])
        rejected.push(await c.send(offer('stock'), input).catch(code))
      return rejected
    }), ['INVALID_TYPE', 'UNKNOWN_FIELD', 'UNKNOWN_FIELD', 'MISSING_FIELD'])
    assert.equal(gets.length, 0)
    const one = { itemId: 'ink', available: 42 }
    const refused = ['INVALID_RESPONSE', []]
    for (const [rows, expected] of [
      [[one], [null, [one]]],
      [[], refused],
      [[one, one], refused],
      [[{ ...one, itemId: 'other' }], refused],
      [[{ ...one, hidden: true }], refused],
    ]) {
      batch = JSON.stringify(rows)
      const result = await page.evaluate(async () => {
        const receipt = await c.send(offer('tray'), { itemId: 'ink' })
        return [receipt.code ?? null, receipt.rows]
      })
      assert.deepEqual(result, expected)
    }
    assert.deepEqual(lists, Array(5).fill(['GET', '/inventory/?sku=ink&start=0&all=false', undefined, undefined]))
    assert.deepEqual(await page.evaluate(async () => {
      const get = async (id) => (await c.send(offer(id), { itemId: 'ink' })).rows
      return [await get('spare'), await get('depot')]
    }), [[{ itemId: 'ink', available: 22 }], [{ itemId: 'ink', available: 22 }]])
    assert.deepEqual(posts, [
      ['POST', '/effect', 'signed=yes', undefined, '{"action":"spare.read","input":{"itemId":"ink"}}'],
      ['POST', '/hosted', 'signed=yes', 'first', '{"action":"depot.read","input":{"itemId":"ink"}}'],
    ])

    const delayed = Promise.withResolvers()
    answer = delayed.resolve
    await page.evaluate(() => {
      globalThis.pending = read()
    })
    const response = await incoming(delayed)
    assert.deepEqual(await page.evaluate(async () => {
      const add = offer('meter')
      const local = await c.send(add, { amount: 7 })
      return [local.rows, c.getSnapshot().stock.busy]
    }), [[{ meterCount: 7 }], true])
    assert.equal(gets.length, 1)
    assert.equal(posts.length, 2)
    response.end(good)
    assert.deepEqual(await page.evaluate(async () => (await pending).rows), [{ title: 'A+B', available: 9 }])

    const invalid = [
      '', 'null', '[]', '{"item":null}', '{"item":{}}', 'not JSON',
      good.replace('A+B', 'someone else'), good.replace('12', '2'),
      good.replace('12', '"12"'), good.replace('12', 'true'), good.replace('12', 'null'),
      good.replace('12', '12.0'), good.replace('12', '120e-1'), good.replace('12', '50001'),
      good.replace('12', '9007199254740992'), good.replace('12', '9,"on_hand":12'),
      good.replace('12', '9,"on_ha\\u006ed":12'), good.replace('"North"', '1,"supplier":"North"'),
      good.replace('North', 'a'.repeat(120 * 1024)),
      Buffer.concat([Buffer.from(good.slice(0, -2)), Buffer.from([0xff, 34, 125])]),
    ]
    for (const [status, body, expected] of [
      ...invalid.map((body) => [200, body, 'INVALID_RESPONSE']),
      [206, good, 'INVALID_RESPONSE'], [503, good, 'TRANSPORT'], [307, good, 'TRANSPORT'], [200, good, null],
    ]) {
      answer = (res) => res.writeHead(status, { location: '/unexpected' }).end(body)
      const result = await page.evaluate(async () => {
        const receipt = await read()
        return [receipt.code ?? null, receipt.rows, c.isCurrent(receipt)]
      })
      assert.deepEqual(result, [expected, expected ? [] : [{ title: 'A+B', available: 9 }], true])
    }
    await page.close()

    for (const status of [401, 403]) {
      const denied = await open()
      answer = (res) => res.writeHead(status).end(good)
      hold = Promise.withResolvers()
      await denied.evaluate(() => {
        globalThis.saved = offer('meter')
        globalThis.sibling = c.send(offer('spare'), { itemId: 'ink' }).catch(code)
      })
      const late = await incoming(hold)
      const result = await denied.evaluate(async () => {
        const outcome = await read().catch(code)
        return [outcome, await sibling, await c.send(saved, { amount: 1 }).catch(code),
          c.getSnapshot(), c.getServerSnapshot(), app.actor ?? null]
      })
      // The denied task and the app report the cause. The in-flight sibling
      // closes as part of the app group and never receives its late reply.
      assert.deepEqual(result, ['FORBIDDEN', 'CLOSED', 'FORBIDDEN', {}, {}, null])
      late.end('{"kind":"fact","api":1,"data":{"itemId":"ink","available":99}}')
      assert.deepEqual(await denied.evaluate(() => c.getSnapshot()), {})
      await denied.close()
    }
    assert.equal(gets.length, 1 + invalid.length + 4 + 2)
    for (const item of gets) assert.deepEqual(item, ['GET', path + 'A%2BB', undefined, undefined, undefined])
    assert.deepEqual(sessions, Array(3).fill(['GET', '/who', 'signed=yes', undefined]))
    assert.equal(downloads, 3)
    assert.equal(posts.length, 4)
    assert.deepEqual(unknown, [])
    return { gets: gets.length, lists: lists.length, posts: posts.length, sessions: sessions.length, rejectedBodies: invalid.length }
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

let server
try {
  const setup = install()
  const { serve } = await import(pathToFileURL(file('server.mjs')))
  server = await serve() // Uses the unmodified example and freezes its published assets.
  const existing = await fetch(originOf(server) + path + 'Vellum')
  assert.equal(existing.status, 200)
  assert.deepEqual(await existing.json(), { item: { name: 'Vellum', on_hand: 7, on_hold: 7 }, warehouse: 'Seoul' })
  mixed()
  for (const name of (process.argv[3] ?? 'chromium').split(',')) {
    const browser = await launch(name)
    const errors = []
    try {
      await example(browser, server, errors)
      const counts = await boundary(browser, errors)
      assert.deepEqual(errors, [])
      console.log('installed REST browser passed', name, { ...setup, ...counts })
    } finally {
      await browser.close()
    }
  }
} finally {
  server?.closeAllConnections()
  server?.close()
  rmSync(work, { recursive: true, force: true, maxRetries: 3 })
}
