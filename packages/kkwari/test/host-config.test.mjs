// Installed application only. Neither the UI nor the fixture may supply a
// grant. A reader sees the revision, a detail reader also sees the count,
// and the director-only flag must be absent from the generated surface.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'

const host = {
  version: 1,
  session: '/auth/session',
  effects: '/v1/actions',
  events: '/events/live',
  modules: {
    depot: {
      scope: 'review',
      grants: ['reader', 'detail'],
      open: 'inventory.fetch',
      input: { itemId: 'ink' },
      refresh: 'inventory.refresh',
      follow: 'sse',
    },
  },
}
const config = 'engine/host.json'
const base = 'engine/features/depot/'
const output = 'dist/kkwari/'
const views = [
  {
    case: 'read',
    step: 1,
    scope: 'propose',
    grants: ['reader'],
    fields: ['sequence'],
    actions: ['inventory.fetch'],
  },
  {
    case: 'read',
    step: 1,
    scope: 'review',
    grants: ['reader'],
    fields: ['sequence'],
    actions: ['inventory.fetch', 'inventory.refresh'],
  },
  {
    case: 'read',
    step: 1,
    scope: 'review',
    grants: ['reader', 'detail'],
    fields: ['sequence', 'available'],
    actions: ['inventory.fetch', 'inventory.refresh'],
  },
  {
    case: 'switch',
    step: 2,
    scope: 'review',
    grants: ['reader'],
    fields: ['sequence'],
    actions: ['inventory.fetch', 'inventory.refresh'],
  },
]

function author(read, write) {
  write(base + 'views.json', views)
  write(base + 'cases/read.json', {
    name: 'refresh the selected item',
    scope: 'review',
    steps: [{ action: 'inventory.fetch', input: { itemId: 'ink' } }, { action: 'inventory.refresh' }],
    expect: {
      phases: ['blank', 'reading', 'ready', 'reading', 'ready'],
      effects: ['inventory.fetch', 'inventory.refresh'],
      requests: ['inventory.fetch', 'inventory.refresh'].map((action) => ({
        action,
        input: { itemId: 'ink' },
        afterMs: 0,
      })),
      depotItem: { itemId: 'ink', sequence: 2, available: 41, withheld: false },
    },
  })
  write(base + 'cases/reject.json', {
    name: 'a lost initial read has no rows',
    scope: 'review',
    steps: [{ action: 'inventory.fetch', input: { itemId: 'ink' }, faults: { offline: true } }],
    expect: { phases: ['blank', 'reading', 'unavailable'], effects: ['inventory.fetch'], code: 'TRANSPORT' },
  })
  // A manual switch from an empty item to an available one enables
  // refresh. The second frame cannot prove refresh works on the first.
  write(base + 'cases/switch.json', {
    name: 'refresh is unavailable until an item is in stock',
    scope: 'review',
    steps: ['paper', 'ink'].map((itemId) => ({ action: 'inventory.fetch', input: { itemId } })),
    expect: {
      phases: ['blank', 'reading', 'held', 'reading', 'ready'],
      effects: ['inventory.fetch', 'inventory.fetch'],
      requests: ['paper', 'ink'].map((itemId) => ({
        action: 'inventory.fetch',
        input: { itemId },
        afterMs: 0,
      })),
      depotItem: { itemId: 'ink', sequence: 1, available: 42, withheld: false },
    },
  })
  write(base + 'cases/archive.json', {
    name: 'separate terminal page',
    scope: 'review',
    steps: [{ action: 'inventory.past' }],
    expect: {
      phases: ['blank', 'reading', 'archived'],
      effects: ['inventory.past'],
      requests: [{ action: 'inventory.past', input: {}, afterMs: 0 }],
      depotArchive: { previous: 40 },
    },
  })
  // A refresh takes no user input but still sends the item from Rust state.
  const spec = JSON.parse(read(base + 'contract.json'))
  spec.types.Item.sequence = [1, 4294967295]
  spec.types.Item.withheld = 'bool'
  spec.types.Archive = { previous: [0, 50000] }
  spec.output.depotArchive = 'Archive'
  spec.edges.reading.push('archived', 'held')
  spec.edges.archived = []
  spec.edges.held = ['reading']
  spec.required.held = ['depotItem']
  spec.required.archived = ['depotArchive']
  spec.view = {
    grants: ['reader', 'detail', 'director'],
    columns: [
      { path: 'depotItem.sequence', grant: 'reader', unit: 'count', en: 'Revision', ko: '순번' },
      { path: 'depotItem.available', grant: 'detail', unit: 'count', en: 'Available', ko: '수량' },
      { path: 'depotItem.withheld', grant: 'director', unit: 'boolean', en: 'Held', ko: '보류' },
      { path: 'depotArchive.previous', grant: 'reader', unit: 'count', en: 'Previous', ko: '기록' },
    ],
    omit: ['depotItem.itemId'],
  }
  const first = spec.commands[0]
  first.action = 'inventory.fetch'
  first.from.push('held')
  first.scopes = ['review', 'propose']
  first.grant = 'reader'
  spec.commands.push({
    ...first,
    id: 'Refresh',
    action: 'inventory.refresh',
    input: {},
    from: ['ready'],
    scopes: ['review'],
  })
  spec.commands.push({
    ...first,
    id: 'Past',
    action: 'inventory.past',
    input: {},
    request: {},
    reply: 'Archive',
    from: ['blank'],
    scopes: ['review'],
    query: 'depotArchive',
  })
  write(base + 'contract.json', spec)
  write(
    base + 'mod.rs',
    read(base + 'mod.rs')
      .replace('item: Option<Item>,', 'item: Option<Item>, archive: Option<Archive>,')
      .replace('self.item = None;', 'let previous = self.item.take();')
      .replace(
        'Command::Read { item_id } =>',
        'Command::Past {} => Ok(Request::Past {}.send(Phase::Reading)),\n' +
          'Command::Refresh {} => { let item_id = previous.unwrap().item_id; Ok(Request::Refresh { item_id }.send(Phase::Reading)) },\n' +
          'Command::Read { item_id } =>',
      )
      .replace('Ok(Reply::Read(row))', 'Ok(Reply::Read(row) | Reply::Refresh(row))')
      .replace('self.item = Some(row);', 'let held = row.available == 0; self.item = Some(row);')
      .replace('Change::to(Phase::Ready)', 'Change::to(if held { Phase::Held } else { Phase::Ready })')
      .replace(
        'Ok(Reply::Read(_))',
        'Ok(Reply::Past(row)) => { self.archive = Some(row); return Ok(Change::to(Phase::Archived)); }, Ok(_)',
      )
      .replace(
        'depot_item: self.item.clone(),',
        'depot_item: self.item.clone(), depot_archive: self.archive.clone(),',
      ),
  )
  write(base + 'fixture.json', [
    {
      action: 'inventory.fetch',
      input: { itemId: 'paper' },
      data: { itemId: 'paper', available: 0, sequence: 1, withheld: false },
    },
    {
      action: 'inventory.fetch',
      input: { itemId: 'ink' },
      data: { itemId: 'ink', available: 42, sequence: 1, withheld: false },
    },
    {
      action: 'inventory.refresh',
      input: { itemId: 'ink' },
      data: { itemId: 'ink', available: 41, sequence: 2, withheld: false },
    },
    { action: 'inventory.past', input: {}, data: { previous: 40 } },
  ])
}

test('the optional host is verified against the installed engine before publication', async (t) => {
  const app = mkdtempSync(join(tmpdir(), 'kkwari host '))
  t.after(() => rmSync(app, { recursive: true, force: true }))
  const file = (name) => join(app, name)
  const read = (name) => readFileSync(file(name), 'utf8')
  const write = (name, data) =>
    writeFileSync(file(name), typeof data === 'string' ? data : JSON.stringify(data))
  const archive = resolve(import.meta.dirname, '../../../dist/framework/kkwari-0.1.0.tgz')
  write('package.json', { name: 'host-test', type: 'module', private: true })
  execFileSync(
    'npm',
    ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--save-dev', archive],
    { cwd: app },
  )
  const cli = (args, code, path) => {
    const result = spawnSync(file('node_modules/.bin/kkwari'), args.split(' '), {
      cwd: app,
      encoding: 'utf8',
      timeout: 180000,
    })
    assert.ifError(result.error)
    const report = JSON.parse(result.stdout)
    const detail = args + ': ' + result.stdout.slice(0, 1000) + result.stderr
    assert.equal(result.status, code ? 1 : 0, detail)
    assert.equal(report.ok, !code, detail)
    if (code) assert.equal(report.error?.code, code, detail)
    if (path) assert.equal(report.error.path, path, detail)
    return report
  }
  function digest() {
    const hash = createHash('sha256')
    for (const entry of readdirSync(file(output), { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name))
      .sort())
      hash.update(entry).update(readFileSync(entry))
    return hash.digest('hex')
  }
  const binding = async (id) =>
    (await import(pathToFileURL(file(output + 'binding.mjs')).href + '?' + id)).default
  const optional = ['session.mjs', 'streams.mjs', 'runtime/session.mjs']
  cli('init')
  cli('new meter')
  const local = cli('build --brief')
  assert.equal(local.requiresEndpoint, false)
  assert.equal(Object.hasOwn(local, 'hosted'), false)
  const anonymous = await binding('public')
  assert.equal(Object.hasOwn(anonymous, 'host'), false)
  assert.match(anonymous.buildId, /^[0-9a-f]{64}$/)
  assert.doesNotMatch(read(output + 'index.d.mts'), /\b(endpoint|actor|connection)\b/)
  for (const name of optional) assert.equal(existsSync(file(output + name)), false)
  assert.doesNotMatch(read(output + 'worker.mjs'), /['"]\.\/(?:session|reads)\.mjs['"]/)
  const publicTree = digest()
  await t.test('a local Worker change updates the build ID without changing Wasm', async () => {
    const worker = 'node_modules/kkwari/packages/kkwari/sdk/worker.mjs'
    const original = read(worker)
    try {
      write(worker, original + '\n// separate distribution\n')
      cli('build --brief')
      const next = await binding('local-change')
      assert.equal(next.wasmSha256, anonymous.wasmSha256)
      assert.notEqual(next.buildId, anonymous.buildId)
    } finally {
      write(worker, original)
    }
    cli('build --brief')
    assert.equal(digest(), publicTree)
  })
  cli('new depot --api')
  author(read, write)
  cli('check depot --brief')
  cli('build --brief', 'NO_PUBLIC_ENTRY')
  assert.equal(digest(), publicTree)
  write(config, '{"version":1,"\\u0076ersion":1}')
  cli('check --brief', 'DUPLICATE_KEY', '$.version')
  write(config, host)
  cli('check --brief')
  const built = cli('build --brief')
  assert.equal(built.requiresEndpoint, false)
  assert.deepEqual(built.hosted, ['depot'])
  const active = await binding('private')
  assert.deepEqual(active.host, host)
  assert.match(active.buildId, /^[0-9a-f]{64}$/)
  assert.deepEqual(active.recoveries, [])
  assert.equal(active.external, false)
  const refresh = active.commands.find((c) => c.action === 'inventory.refresh')
  assert.deepEqual(Object.keys(refresh.inputSchema.properties), [])
  assert.deepEqual(Object.keys(refresh.requestSchema.properties), ['itemId'])
  assert.deepEqual(active.commands.map((c) => c.action).sort(), [
    'inventory.fetch',
    'inventory.past',
    'inventory.refresh',
    'meter.add',
    'meter.clear',
  ])
  for (const name of optional) assert.ok(existsSync(file(output + name)), name)
  assert.doesNotMatch(read(output + 'index.d.mts'), /withheld|director|sessionId/)
  // The deployment verifier resolves every import, including lazy ones.
  assert.match(read(output + 'worker.mjs'), /['"]\.\/session\.mjs['"]/)
  assert.doesNotMatch(read(output + 'worker.mjs'), /['"]\.\/reads\.mjs['"]/)
  const saved = digest()
  assert.equal(cli('build --brief').changed, false)

  await t.test('the same Wasm cannot authorize a different host, Worker or runtime', async () => {
    // A different path changes no Rust or declaration bytes. It must still
    // invalidate a cached Worker before any session or effect request.
    write(config, { ...host, effects: '/v2/actions' })
    cli('build --brief')
    const ids = new Set([active.buildId])
    async function distinct(name) {
      const next = await binding(name)
      assert.equal(next.wasmSha256, active.wasmSha256)
      assert.match(next.buildId, /^[0-9a-f]{64}$/)
      assert.equal(ids.has(next.buildId), false, name)
      ids.add(next.buildId)
    }
    await distinct('effects')
    write(config, host)
    for (const path of ['packages/kkwari/sdk/worker.mjs', 'runtime/session.mjs']) {
      const source = 'node_modules/kkwari/' + path
      const original = read(source)
      try {
        write(source, original + '\n// separate distribution\n')
        cli('build --brief')
        await distinct(path)
      } finally {
        write(source, original)
      }
    }
    cli('build --brief')
    assert.equal((await binding('restored')).buildId, active.buildId)
    assert.equal(digest(), saved)
  })

  await t.test('types reflect the opening grant and the session ceiling', (ts) => {
    let compiler
    try {
      compiler = createRequire(import.meta.url).resolve('typescript/bin/tsc')
    } catch {
      return ts.skip('Install repository devDependencies for the TypeScript checks.')
    }
    write(
      'app.mts',
      `
      import { startKkwari, type Rows, type Inputs } from './dist/kkwari/index.mjs'
      const app = await startKkwari({lang:'ko'})
      const present: { readonly actor: string | undefined } = app
      type Link = 'online' | 'reconnecting' | 'delayed'
      const off = app.connection.watch((state) => {
        const status: Link | undefined = state?.depot
        // @ts-expect-error closing or revocation clears the snapshot
        const always: Link = state.depot
        if (!state) return
        const checked: Link = state.depot
        const statuses: readonly (typeof state.depot)[] = ['online', 'reconnecting', 'delayed']
        // @ts-expect-error a connected stream may still be waiting for a successful refresh
        const linkOnly: 'online' | 'reconnecting' = state.depot
        // @ts-expect-error a closed app clears its snapshot
        const closed: typeof state.depot = 'closed'
        // @ts-expect-error local siblings have no stream
        state.meter
        // @ts-expect-error a stream does not confer business authority
        state.canWrite
        // @ts-expect-error connection state is immutable
        state.depot = 'online'
      })
      off()
      // @ts-expect-error a page cannot replace the connection reader
      app.connection = app.connection
      // @ts-expect-error closing or revocation clears the bound actor
      const permanent: string = app.actor
      // @ts-expect-error the page cannot switch the actor
      app.actor = "viewer"
      // @ts-expect-error the session identifier stays inside the Worker
      app.id
      // @ts-expect-error the page has no grant list
      app.permissions
      // @ts-expect-error the caller cannot choose an actor
      await startKkwari({actor:"viewer"})
      await startKkwari()
      declare const row: Rows['depot']
      const revision: number = row.sequence
      const count: number | undefined = row.available
      // @ts-expect-error the session may not have the detail grant
      const guaranteed: number = row.available
      // @ts-expect-error the director grant is not in the ceiling
      row.withheld
      // @ts-expect-error a terminal query from blank is absent after automatic opening
      row.previous
      // @ts-expect-error the Worker needs its initial descriptor but no such UI action is reachable
      type Isolated = Inputs['inventory.past']
      // @ts-expect-error a request argument omitted from the view is not a column
      row.itemId
      // @ts-expect-error browser rows are immutable
      row.sequence = 3
      // @ts-expect-error no endpoint override for the session transport
      await startKkwari({endpoint:'/other'})
      const untrusted = { lang:'ko', grants:['director'] } as const
      // @ts-expect-error a caller cannot inject a grant list through a variable
      await startKkwari(untrusted)
      const refresh = app.controller.getSnapshot().depot?.actions.find(o=>o.action==='inventory.refresh')
      if (refresh) {
        await app.controller.send(refresh)
        // @ts-expect-error Rust, not the caller, supplies the request's item identifier
        await app.controller.send(refresh, {itemId:'ink'})
      }
      // @ts-expect-error no extra authority in an action's payload
      const elevated: Inputs['inventory.fetch'] = {itemId:'ink', role:'director'}
    `,
    )
    const result = spawnSync(
      process.execPath,
      [compiler, '--strict', '--noEmit', '--target', 'ES2022', '--module', 'NodeNext', 'app.mts'],
      { cwd: app, encoding: 'utf8' },
    )
    assert.equal(result.status, 0, result.stdout + result.stderr)
  })

  await t.test('reject malformed settings before running fixtures', () => {
    function refuse(overrides, code, path, command = 'check --brief') {
      write(config, { ...host, ...overrides })
      const result = cli(command, code, path)
      assert.equal(result.error.file, config)
      assert.equal(result.runs, 0)
    }
    function route(settings, code, key, command) {
      const depot = { ...host.modules.depot, ...settings }
      refuse({ modules: { depot } }, code, '$.modules.depot.' + key, command)
    }
    write(config, JSON.stringify(host).replace('"version":1', '"version":1.0'))
    cli('check depot --brief', 'INVALID_TYPE', '$.version')
    refuse({ version: 2 }, 'INVALID_HOST', '$.version')
    refuse({ token: 'secret' }, 'UNKNOWN_FIELD', '$.token')
    refuse({ effects: undefined }, 'MISSING_FIELD', '$.effects')
    for (const session of [
      '//elsewhere',
      '/v1/../secret',
      '/a%2fb',
      '/api?x=1',
      '/a\n',
      '/' + 'x'.repeat(256),
    ])
      refuse({ session }, 'INVALID_HOST_PATH', '$.session')
    refuse({ events: undefined }, 'MISSING_FIELD', '$.events')
    refuse({ socket: '/unused' }, 'UNUSED_SETTING', '$.socket')
    refuse({ socket: '/unused' }, 'UNUSED_SETTING', '$.socket', 'check depot --brief')
    refuse({ modules: { ...host.modules, other: host.modules.depot } }, 'UNKNOWN_MODULE', '$.modules.other')
    route({ scope: 'public' }, 'INVALID_SCOPE', 'scope')
    route({ grants: ['reader', 'detail', 'detail'] }, 'DUPLICATE_ITEM', 'grants[2]')
    route({ grants: ['reader', 'detail', 'invented'] }, 'INVALID_GRANT', 'grants[2]')
    route({ grants: ['detail'] }, 'INVALID_OPEN', 'open')
    route({ via: 'ws' }, 'INVALID_TRANSPORT', 'via')
    route({ follow: 'http' }, 'INVALID_TRANSPORT', 'follow')
    route({ follow: undefined }, 'UNUSED_SETTING', 'refresh')
    route({ actor: 'me' }, 'UNKNOWN_FIELD', 'actor')
    route({ open: undefined }, 'UNUSED_SETTING', 'input')
    for (const open of ['meter.add', 'inventory.refresh', 'inventory.past'])
      route({ open }, 'INVALID_OPEN', 'open')
    route({ input: null }, 'INVALID_TYPE', 'input')
    route({ input: undefined }, 'MISSING_FIELD', 'input.itemId')
    route({ input: { itemId: 'ink', role: 'admin' } }, 'UNKNOWN_FIELD', 'input.role')
    route({ input: { itemId: '../' } }, 'INVALID_FORMAT', 'input.itemId')
    route({ refresh: 'inventory.fetch' }, 'INVALID_REFRESH', 'refresh')
    route({ refresh: undefined }, 'MISSING_FIELD', 'refresh')
    route({ open: 'depot.bad' }, 'INVALID_OPEN', 'open', 'build --brief')
    cli('check meter --brief')
    cli('check depot --case read --brief', 'INVALID_OPEN', '$.modules.depot.open')
    assert.equal(digest(), saved)
  })

  await t.test('require independent grant coverage and protect earlier output', () => {
    const differentInput = structuredClone(host)
    differentInput.modules.depot.input.itemId = 'paper'
    write(config, differentInput)
    for (const cmd of ['check depot --brief', 'build --brief'])
      cli(cmd, 'INVALID_REFRESH', '$.modules.depot.refresh')
    assert.equal(digest(), saved)
    differentInput.modules.depot.input.itemId = 'absent'
    write(config, differentInput)
    const missing = cli('check depot --brief', 'MISSING_HOST_EXAMPLE')
    assert.equal(missing.error.file, base + 'views.json')
    // A one-time read also needs a successful example. The offline case
    // dispatches the right command, but never completes the opening read.
    const once = { scope: 'review', grants: ['reader'], open: 'inventory.fetch', input: { itemId: 'ink' } }
    write(config, { version: 1, session: '/who', effects: '/perform', modules: { depot: once } })
    write(base + 'views.json', [{ ...views[1], case: 'reject', fields: [], actions: ['inventory.fetch'] }])
    cli('check depot --brief', 'MISSING_HOST_EXAMPLE')
    write(config, host)
    // A later example is sufficient if its initial frame also permits
    // refresh. Authors need not duplicate an otherwise complete example.
    write(
      base + 'views.json',
      views.map((v) => (v.case === 'read' && v.scope === 'review' ? { ...v, step: 2 } : v)),
    )
    cli('check depot --brief')
    const mismatch = structuredClone(views)
    mismatch[1].fields.push('withheld')
    write(base + 'views.json', mismatch)
    const diagnostic = cli('check depot --brief', 'VIEW_MISMATCH', '$[1].fields[1]').error
    assert.equal(diagnostic.repro, './node_modules/.bin/kkwari context depot --view --case read')
    const replay = cli(diagnostic.repro.slice('./node_modules/.bin/kkwari '.length))
    assert.ok(replay.sources[base + 'cases/read.json'])
    write(base + 'views.json', [views[1]])
    const missed = cli('check depot --brief', 'MISSING_HOST_VIEW')
    assert.equal(missed.error.file, base + 'views.json')
    write(base + 'views.json', views)
    rmSync(file(config))
    symlinkSync('features/depot/contract.json', file(config))
    cli('build --brief', 'INVALID_SOURCE_PATH')
    rmSync(file(config))
    write(config, host)
    const records = read(base + 'fixture.json')
    rmSync(file(base + 'fixture.json'))
    write(
      base + 'fixture.mjs',
      "import { writeFileSync } from 'node:fs'\nwriteFileSync('engine/host.json', '{}')\nthrow Error('edited during verification')",
    )
    cli('build --brief', 'SOURCE_CHANGED')
    assert.equal(digest(), saved)
    rmSync(file(base + 'fixture.mjs'))
    write(base + 'fixture.json', records)
    write(config, host)
    const original = read(base + 'contract.json')
    const hidden = JSON.parse(original)
    hidden.view.columns[0].grant = 'detail'
    write(base + 'contract.json', hidden)
    cli('check depot --brief', 'INVALID_SEQUENCE', '$.modules.depot.follow')
    assert.equal(digest(), saved)
    write(base + 'contract.json', original)
  })

  await t.test('host settings can change without changing Wasm or the public endpoint contract', async () => {
    const manual = {
      version: 1,
      session: '/auth',
      effects: '/tasks',
      modules: { depot: { scope: 'propose', grants: ['reader'] } },
    }
    write(config, manual)
    cli('check depot --brief')
    cli('build --brief')
    const bound = await binding('manual')
    assert.deepEqual(bound.host, manual)
    assert.equal(bound.external, false)
    assert.equal(bound.commands.find((c) => c.action === 'inventory.fetch').module, 'depot')
    assert.deepEqual(
      bound.commands.filter((c) => c.module === 'depot').map((c) => c.action),
      ['inventory.fetch'],
    )
    assert.doesNotMatch(read(output + 'index.d.mts'), /available|withheld|previous|inventory.refresh/)
    assert.doesNotMatch(read(output + 'index.d.mts'), /\bconnection\b/)
    const socket = structuredClone(host)
    delete socket.events
    socket.socket = '/v1/socket'
    Object.assign(socket.modules.depot, { follow: 'ws', via: 'ws' })
    write(config, socket)
    const changed = cli('build --brief')
    assert.equal(changed.changed, true)
    assert.equal(changed.wasmSha256, built.wasmSha256)
    assert.equal(changed.rebuilt, false)
    assert.deepEqual((await binding('ws')).host, socket)
    write(config, { ...host, modules: { depot: { ...host.modules.depot, grants: ['reader'] } } })
    cli('build --brief')
    assert.doesNotMatch(read(output + 'index.d.mts'), /available|withheld/)
    const once = { scope: 'review', grants: ['reader'], open: 'inventory.fetch', input: { itemId: 'ink' } }
    const mixed = { version: 1, session: '/who', effects: '/perform', modules: { depot: once } }
    write(config, mixed)
    cli('new plain --api')
    const both = cli('build --brief')
    assert.equal(both.requiresEndpoint, true)
    assert.deepEqual(both.hosted, ['depot'])
    const publicRead = await binding('mixed')
    assert.equal(publicRead.external, true)
    assert.deepEqual(publicRead.host, mixed)
    assert.match(read(output + 'index.d.mts'), /readonly actor:string \| undefined/)
    assert.doesNotMatch(read(output + 'index.d.mts'), /\bconnection\b/)
    assert.match(read(output + 'index.d.mts'), /readonly endpoint:string/)
    rmSync(file(config))
    rmSync(file(base), { recursive: true })
    const anonymous = cli('build --brief')
    assert.equal(anonymous.requiresEndpoint, true)
    assert.equal(Object.hasOwn(anonymous, 'hosted'), false)
    assert.doesNotMatch(read(output + 'index.d.mts'), /\bactor\b/)
    for (const name of optional) assert.equal(existsSync(file(output + name)), false)
  })
})
