import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { active, engines, manifest, root, common } from '../node/cores.mjs'
import { capture, compare, replay, openLab, makeCaller } from '../node/lab.mjs'
import { names, load, verify, validateScenario } from '../node/scenarios.mjs'
import { toolAdapter, toolsFor } from '../runtime/tools.mjs'
import { MCP_PROTOCOL } from '../adapters/mcp.mjs'

const pool = engines()
after(() => pool.close())
const book = { workshopId: 'ws-7', quantity: 1 }
const cli = (args, input) => execFileSync(root + 'kkwari', args, { input, encoding: 'utf8' }).trim()

for (const name of names()) {
  test('fixture + 3 adapters × 2 runtimes: ' + name, async () => {
    const { report } = await verify(pool, load(name), ['native', 'wasm'])
    assert.equal(report.runs, 6)
    assert.equal(report.ok, true, JSON.stringify(report))
  })
}

test('the six callers also agree with independent backends and clocks', async () => {
  const all = await Promise.all(
    ['native', 'wasm'].flatMap((target) =>
      ['web', 'cli', 'ai'].map(async (channel) => {
        const effects = []
        const phases = []
        const { session, fixture } = await openLab(pool, {
          target,
          scope: 'review',
          observe: (event, { effect }) => {
            if (effect) effects.push(effect)
          },
        })
        try {
          session.watch((view) => phases.push(view.phase))
          const call = await makeCaller(channel, session, 'review', active)
          const proposal = await call({ action: 'reservation.prepare', input: book })
          fixture.configure({ drop: true, compete: true })
          const result = await call({ action: 'reservation.confirm', input: {} })
          return { phases, effects, proposal, result, stats: fixture.stats() }
        } finally {
          await session.close()
        }
      }),
    ),
  )
  for (const run of all) assert.deepEqual(run, all[0])
  assert.deepEqual(
    all[0].effects.map((e) => [e.action, e.input, e.afterMs]),
    [
      ['workshop.read', { workshopId: 'ws-7' }, 0],
      ['reservation.prepare', { ...book, operationId: 'op-demo', resourceVersion: 41 }, 0],
      [
        'reservation.confirm',
        { workshopId: 'ws-7', operationId: 'op-demo', proposalId: 'p-demo', resourceVersion: 41 },
        0,
      ],
      ['reservation.status', { workshopId: 'ws-7', operationId: 'op-demo' }, 250],
    ],
  )
  assert.equal(all[0].stats.bookedByOwner, false)
  assert.equal(all[0].result.phase, 'conflict')
})

test('trace comparison detects a different effect even when all final fields match', async () => {
  const { trace } = await capture(pool, load('lost-reply'))
  trace.frames[5].effect.input.resourceVersion = 123
  const comparison = await compare(pool, trace)
  assert.equal(comparison.ok, false)
  for (const result of comparison.results) {
    assert.equal(result.final.phase, 'confirmed')
    assert.equal(result.diff.path, '$.frames[5].effect.input.resourceVersion')
    assert.equal(result.diff.actual, 41)
  }
})

test('trace comparison detects an intermediate-only phase mutation', async () => {
  const { trace } = await capture(pool, load('lost-reply'))
  trace.frames[6].view.phase = 'confirmed'
  const result = await replay(pool, trace, 'ai', 'native')
  assert.equal(result.diff.path, '$.frames[6].view.phase')
  assert.equal(result.diff.actual, 'outcomeUnknown')
  assert.equal(result.final.phase, 'confirmed')
})

test('a trace is a closed test, not an instruction to perform a URL or run code', async () => {
  const { trace } = await capture(pool, load('last-seat'))
  trace.frames[1].event.input.url = 'https://untrusted.invalid/'
  assert.equal((await replay(pool, trace, 'web', 'wasm')).ok, false)
  await assert.rejects(replay(pool, { format: 'relay.trace/2', frames: [] }, 'web', 'wasm'), {
    code: 'INVALID_TRACE',
  })
  assert.throws(() => validateScenario({ ...load('last-seat'), perform: 'bad' }), {
    code: 'INVALID_SCENARIO',
  })
})

test('CLI trace piping, structured output and exit codes', () => {
  const trace = cli(['replay', 'lost-reply', '--trace', '--target', 'native'])
  const report = JSON.parse(cli(['replay', '-', '--target', 'wasm', '--json'], trace))
  assert.equal(report.ok, true)
  assert.equal(report.runs, 3)
  const changed = JSON.parse(trace)
  changed.frames[2].view.workshop.remainingSeats = 100
  const bad = spawnSync(root + 'kkwari', ['replay', '-', '--json'], {
    input: JSON.stringify(changed),
    encoding: 'utf8',
  })
  assert.equal(bad.status, 1)
  assert.match(bad.stdout, /remainingSeats/)
  const invalid = spawnSync(root + 'kkwari', ['run', 'reservation.confirm', '{}'], { encoding: 'utf8' })
  assert.equal(invalid.status, 1)
  assert.equal(JSON.parse(invalid.stderr).error, 'NOT_ALLOWED')
  const quote = JSON.parse(cli(['run', 'edition.quote', '{"copies":101,"inks":2}']))
  assert.equal(quote.quote.totalKrw, 15760)
})

test('the CLI and actual MCP stdio process give the same public results', () => {
  const commands = [
    { action: 'reservation.prepare', input: book },
    { action: 'reservation.status', input: { workshopId: 'ws-7' } },
  ]
  const data = commands.map((c) => JSON.stringify(c)).join('\n') + '\n'
  const results = cli(['batch', '--target', 'wasm'], data)
    .split('\n')
    .map((line) => JSON.parse(line))
  const requests = [
    {
      id: 1,
      method: 'initialize',
      params: { protocolVersion: MCP_PROTOCOL, capabilities: {}, clientInfo: { name: 'test', version: '1' } },
    },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    ...commands.map(({ action, input }, i) => ({
      id: 3 + i,
      method: 'tools/call',
      params: { name: action.replace('.', '_'), arguments: input },
    })),
    { id: 5, method: 'tools/call', params: { name: 'reservation_confirm', arguments: { approved: true } } },
    {
      id: 6,
      method: 'tools/call',
      params: { name: 'reservation_status', arguments: { workshopId: 'ws-7', approved: true } },
    },
  ]
  const rpc = cli(
    ['mcp'],
    requests.map((msg) => JSON.stringify({ jsonrpc: '2.0', ...msg })).join('\n') + '\n',
  )
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(rpc.length, 6)
  assert.equal(rpc[0].result.protocolVersion, MCP_PROTOCOL)
  const listed = rpc[1].result.tools.map((t) => t.name)
  assert.deepEqual(
    listed.filter((t) => /^(workshop|reservation|edition)_/.test(t)),
    ['workshop_read', 'reservation_prepare', 'reservation_status', 'edition_quote', 'edition_undo'],
  )
  assert.deepEqual(
    listed,
    manifest.commands.filter((c) => c.scopes.includes('propose')).map((c) => c.action.replace('.', '_')),
  )
  assert.deepEqual(
    rpc.slice(2, 4).map((r) => r.result.structuredContent),
    results,
  )
  assert.equal(rpc[4].error.code, -32602)
  assert.equal(rpc[5].result.isError, true)
  assert.deepEqual(rpc[5].result.structuredContent.actions, ['reservation.status'])
  assert.doesNotMatch(JSON.stringify(rpc), /proposalId|operationId|op-demo|p-demo|generation|authorization/i)
})

test('MCP refuses calls before initialization and ignores client privilege claims', () => {
  const lines = [
    { id: 1, method: 'tools/list' },
    {
      id: 2,
      method: 'initialize',
      params: { protocolVersion: 'old', clientInfo: { name: 'review', version: '1' }, scope: 'review' },
    },
    { method: 'notifications/initialized' },
    { id: 3, method: 'tools/list' },
    { id: 4, method: 'ping' },
    { id: 5, method: 'unknown' },
  ]
    .map((item) => JSON.stringify({ jsonrpc: '2.0', ...item }))
    .join('\n')
  const output = cli(['mcp'], 'invalid\n' + lines + '\n')
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(output[0].error.code, -32700)
  assert.equal(output[1].error.code, -32002)
  assert.equal(output[2].result.protocolVersion, MCP_PROTOCOL)
  assert.equal(
    output[3].result.tools.some((t) => t.name === 'reservation_confirm'),
    false,
  )
  assert.deepEqual(output[4].result, {})
  assert.equal(output[5].error.code, -32601)
})

test('a limited tool view cannot advertise or call review actions', async () => {
  const { session } = await openLab(pool, { scope: 'review' })
  try {
    const tools = toolAdapter(session, manifest, 'propose', active)
    const { structuredContent } = await tools.call({ name: 'reservation_prepare', arguments: book })
    assert.deepEqual(structuredContent.actions, ['reservation.status'])
    assert.ok(session.read().actions.includes('reservation.confirm'))
    await assert.rejects(tools.call({ name: 'reservation_confirm' }), { code: 'TOOL_NOT_FOUND' })
    assert.equal(session.read().phase, 'awaitingConfirmation')
    const output = common({
      ...session.read(),
      unknown: 'private',
      workshop: { ...session.read().workshop, extra: 'private' },
    })
    assert.doesNotMatch(JSON.stringify(output), /private|proposalId|operationId/)
  } finally {
    await session.close()
  }
})

test('build artifacts are derived from the same native catalogue', () => {
  const native = JSON.parse(execFileSync(root + 'target/release/kkwari-native', ['--describe']))
  assert.deepEqual(native, manifest)
  assert.deepEqual(
    JSON.parse(readFileSync(root + 'dist/tools.json', 'utf8')).tools,
    toolsFor(manifest, 'propose', active),
  )
  assert.deepEqual(
    JSON.parse(cli(['describe', 'reservation.prepare'])),
    manifest.commands.find((c) => c.action === 'reservation.prepare'),
  )
  const wasm = new WebAssembly.Module(readFileSync(root + 'dist/engine.wasm'))
  assert.deepEqual(WebAssembly.Module.imports(wasm), [])
  assert.equal(readFileSync(root + 'dist/engine.wasm').length < 300 * 1024, true)
})
