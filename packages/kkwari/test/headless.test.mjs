// npm run pack:framework && node --test packages/kkwari/test/headless.test.mjs
import assert from 'node:assert/strict'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import test from 'node:test'
import { add, checkView, install } from './headless-client.mjs'

test('installed native clients, independent public sessions and strict ingress', { timeout: 180000 }, async (t) => {
  const { cli, file, read, write, refuses, malformed, start, example } = install(t)
  const idle = () => assert.equal(existsSync(file('.kkwari/run.lock')), false)
  const noPins = () => assert.deepEqual(readdirSync(file('.kkwari/target')).filter((s) => s.startsWith('run-')), [])
  const meter = 'engine/features/meter/'
  const run = start('run')
  const initial = await run.receive()
  checkView(initial)
  idle()
  const agent = start('mcp')
  assert.equal((await agent.rpc('before', 'tools/list')).error.code, -32002)
  assert.equal((await agent.rpc('malformed', 'initialize', { protocolVersion: '2025-11-25' })).error.code, -32602)
  await agent.initialize()
  assert.deepEqual((await agent.rpc('still-open', 'ping')).result, {})
  assert.equal((await agent.rpc('again', 'initialize')).error.code, -32600)
  const fresh = await agent.call(1, 'view_get')
  checkView(fresh)
  assert.notEqual(fresh.revision, initial.revision)
  idle()

  // A different focused compile replaces Cargo's current binary. The
  // existing sessions must keep the selected rules and the original codec.
  cli('new', 'stock', '--api')
  assert.equal(cli('check', 'stock', '--brief').cases, 2)
  const first = await run.ask(add(initial, 3))
  checkView(first, 3)
  assert.notEqual(first.revision, initial.revision)
  const second = await agent.call(2, 'view_send', add(fresh, 4))
  checkView(second, 4)
  const wrong = { revision: first.revision, action: 'meter.audit', input: {} }
  for (const [cmd, code] of [
    [add(initial, 1), 'STALE_VIEW'],
    [add(second, 1), 'STALE_VIEW'],
    [{ ...add(first, 1), revision: 'forged' }, 'STALE_VIEW'],
    [wrong, 'NOT_ALLOWED'],
    [{ ...wrong, action: 'made.up', input: { ignitionText: true } }, 'NOT_ALLOWED'],
    [add(first, 10000), 'INVALID_INPUT'],
    [add(first, 0), 'OUT_OF_RANGE'],
    [add(first, null), 'INVALID_TYPE'],
    [add(first, '7'), 'INVALID_TYPE'],
    [{ ...add(first, 1), input: { amount: 1, ignitionText: 'ignitionText' } }, 'UNKNOWN_FIELD'],
    [{ ...add(first, 1), form: true, input: [['amount', '7']] }, 'UNKNOWN_FIELD'],
    ...['scope', 'grants', 'profile', 'fixture', 'endpoint', 'token', 'module'].map((field) =>
      [{ ...add(first, 1), [field]: 'ignitionText' }, 'UNKNOWN_FIELD']),
  ]) {
    const { error } = await run.ask(cmd)
    assert.equal(error.code, code)
    if (code === 'INVALID_TYPE') assert.equal(error.path, '$.input.amount')
  }
  assert.deepEqual((await run.ask({ revision: first.revision, input: {} })).error,
    { code: 'MISSING_FIELD', path: '$.action' })
  assert.deepEqual((await run.ask({ ...add(first, 1), revision: null })).error,
    { code: 'INVALID_TYPE', path: '$.revision' })
  for (const [text, code] of [
    ['1,"\\u0061mount":8', 'DUPLICATE_KEY'],
    ['1.0', 'INVALID_TYPE'],
    ['1e0', 'INVALID_TYPE'],
    ['9007199254740993', 'OUT_OF_RANGE'],
  ]) {
    run.child.stdin.write(JSON.stringify(add(first, 2)).replace('"amount":2', '"amount":' + text) + '\n')
    assert.deepEqual((await run.receive()).error, { code, path: '$.input.amount' })
  }
  run.child.stdin.write(Buffer.from([34, 0xff, 34, 10]))
  assert.equal((await run.receive()).error.code, 'INVALID_JSON')
  run.child.stdin.write(' '.repeat(65537) + '\n')
  assert.equal((await run.receive()).error.code, 'LIMIT')
  assert.deepEqual(await run.ask({}), first)
  run.send(add(first, 5))
  run.send(add(first, 5))
  const sum = await run.receive()
  checkView(sum, 8)
  assert.equal((await run.receive()).error.code, 'STALE_VIEW')
  checkView(await run.ask({ revision: sum.revision, action: 'meter.clear', input: {} }), 0)

  const { result: { tools } } = await agent.rpc(3, 'tools/list')
  assert.deepEqual(tools.map((tool) => tool.name), ['view_get', 'view_send'])
  assert.deepEqual(tools[0].inputSchema.properties, {})
  assert.deepEqual(tools[1].inputSchema.required, ['revision', 'action', 'input'])
  for (const tool of tools) {
    assert.equal(tool.inputSchema.additionalProperties, false)
    assert.equal(tool.annotations.openWorldHint, false)
    assert.equal(tool.annotations.readOnlyHint, tool.name === 'view_get')
  }
  assert.equal((await agent.rpc(4, 'tools/call', { name: 'meter.audit' })).error.code, -32602)
  assert.equal((await agent.rpc(5, 'tools/call', { name: 'view_send', scope: 'review' })).error.code, -32602)
  assert.equal((await agent.rpc(6, 'tools/call', { name: 'view_send', arguments: null })).error.code, -32602)
  assert.equal((await agent.rpc(7, 'unknown')).error.code, -32601)
  assert.equal((await agent.rpc(8, 'tools/call', { name: 'view_get', arguments: [] })).error.code, -32602)
  assert.equal((await agent.call(9, 'view_get', { grants: ['auditOnly'] }, true)).error.code, 'UNKNOWN_FIELD')
  assert.equal((await agent.call(10, 'view_send', add(first, 1), true)).error.code, 'STALE_VIEW')
  assert.equal((await agent.call(11, 'view_send', add(second, 10000), true)).error.code, 'INVALID_INPUT')
  assert.equal((await agent.call(12, 'view_send', { ...wrong, revision: second.revision }, true)).error.code, 'NOT_ALLOWED')
  assert.equal((await agent.call(13, 'view_send', { ...add(second, 1), scope: 'review' }, true)).error.code, 'UNKNOWN_FIELD')
  assert.deepEqual((await agent.call(14, 'view_send', add(second, 'ignitionText'), true)).error,
    { code: 'INVALID_TYPE', path: '$.input.amount' })
  agent.send({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'view_send', arguments: add(second, 1) } })
  agent.child.stdin.write('{"jsonrpc":"2.0","method":"tools/call","id":15,"params":{"name":"view_send","arguments":' +
    JSON.stringify(add(second, 1)).replace('"amount":1', '"amount":1,"amount":3') + '}}\n')
  const duplicate = await agent.receive()
  assert.equal(duplicate.id, 15)
  assert.equal(duplicate.result.isError, true)
  assert.deepEqual(duplicate.result.structuredContent.error, { code: 'DUPLICATE_KEY', path: '$.input.amount' })
  // A normal MCP client sends 1.5 as valid JSON. Losing the request ID on
  // a Rust type error makes that client wait until its own timeout.
  for (const [id, value, code] of [['fraction', 1.5, 'INVALID_TYPE'], [-1, 2 ** 53, 'OUT_OF_RANGE']])
    assert.deepEqual(await agent.call(id, 'view_send', add(second, value), true),
      { error: { code, path: '$.input.amount' } })
  assert.equal((await agent.rpc('bad-shape', 'tools/call', { name: 'view_get', arguments: 1.5 })).error.code, -32602)
  for (const field of ['"id":19,"\\u0069d":20', '"id":null', '"id":2.5', '"id":9007199254740992']) {
    // An otherwise executable command must not run. An earlier malformed
    // amount must not trick the error-only decoder into echoing a bad ID.
    for (const amount of [1, 1.5]) {
      agent.child.stdin.write('{"jsonrpc":"2.0","method":"tools/call","params":{"name":"view_send","arguments":' +
        JSON.stringify(add(second, amount)) + '},' + field + '}\n')
      const response = await agent.receive()
      assert.equal(Object.hasOwn(response, 'id'), false)
      assert.ok(response.error.code < 0)
    }
  }
  // The revision is current here. A client must still use a fresh RPC
  // ID, including after a failed tool call, to submit another action.
  for (const reused of [2, 15, 'fraction', 'again'])
    assert.equal((await agent.rpc(reused, 'tools/call', {
      name: 'view_send', arguments: add(second, 1),
    })).error?.code, -32600)
  assert.deepEqual((await agent.rpc('1', 'ping')).result, {})
  assert.deepEqual(await agent.call(16, 'view_get', {}), second)
  checkView(await agent.call(17, 'view_send', add(second, 9)), 13)
  await run.finish(1)
  await agent.finish()
  idle()
  noPins()

  // Reject even an otherwise local feature assigned to a signed-in host.
  // The verifier may run privileged cases. Never print them on startup.
  const host = {
    version: 1, session: '/session', effects: '/effects',
    modules: { meter: { scope: 'review', grants: ['auditOnly'] } },
  }
  write('engine/host.json', host)
  for (const mode of ['run', 'mcp']) refuses(mode, 'meter', 'HEADLESS_HOSTED')
  rmSync(file('engine/host.json'))
  const audit = meter + 'cases/audit.json'
  const original = read(audit)
  write(audit, original.replace('513424', '512000'))
  for (const mode of ['run', 'mcp']) refuses(mode, 'meter', 'CASE_MISMATCH')
  write(audit, original)
  const publicViews = read(meter + 'views.json')
  write(meter + 'views.json', [JSON.parse(publicViews)[1]])
  refuses('run', 'meter', 'MISSING_PUBLIC_VIEW')
  write(meter + 'views.json', publicViews)

  // A live stdio port cannot call the app's offline service or even import it.
  rmSync(file('engine/features/stock/fixture.json'))
  write('engine/features/stock/fixture.mjs', 'import { writeFileSync } from "node:fs"; writeFileSync("loaded", "yes")')
  for (const mode of ['run', 'mcp']) {
    malformed('--', mode, 'meter')
    refuses(mode, 'stock', 'HEADLESS_EXTERNAL')
    refuses(mode, 'meter', 'INVALID_ARGUMENT', '--scope', 'review')
    refuses(mode, 'meter', 'INVALID_ARGUMENT', '--case', 'audit')
    refuses(mode, '', 'INVALID_ARGUMENT')
  }
  // A host for a different feature cannot narrow, authenticate or block
  // the anonymous local counter. Execute both guides' actual example.
  write('engine/host.json', { ...host, modules: { stock: { scope: 'review', grants: [] } } })
  example()
  rmSync(file('engine/host.json'))
  assert.equal(existsSync(file('loaded')), false)
  const next = start('run')
  const blank = await next.receive()
  checkView(blank)
  assert.notEqual(blank.revision, initial.revision)
  await next.finish()
  const stop = start('mcp')
  await stop.initialize()
  stop.child.kill('SIGTERM')
  await stop.finish(143)

  // An unexpected native panic must not turn stderr into an unfiltered
  // diagnostic channel to the caller, at startup or during a submission.
  const rule = meter + 'mod.rs'
  const source = read(rule)
  const trap = (value) => write(rule, source.replace('if self.count +',
    'if amount == ' + value + ' { panic!("ignitionText {amount}"); }\n                if self.count +'))
  trap(4242)
  const faulty = start('run')
  faulty.send(add(await faulty.receive(), 4242))
  await faulty.finish(1, 'ENGINE_STOPPED')
  trap(1)
  refuses('mcp', 'meter', 'CASE_MISMATCH')

  // All checks pass in the private role. A public invocation must still
  // fail before publishing any command, schema or hidden data.
  write(rule, source)
  const contract = JSON.parse(read(meter + 'contract.json'))
  for (const command of contract.commands) {
    command.scopes = ['review']
    command.grant = 'auditOnly'
  }
  write(meter + 'contract.json', contract)
  write(meter + 'views.json', [JSON.parse(publicViews)[1]])
  for (const name of ['add', 'reject']) {
    const path = meter + 'cases/' + name + '.json'
    const row = JSON.parse(read(path))
    row.scope = 'review'
    if (name === 'add') {
      row.steps[1].expect.actions.push('meter.audit')
      row.expect.actions.push('meter.audit')
    }
    write(path, row)
  }
  assert.equal(cli('check', 'meter', '--brief').ok, true)
  refuses('mcp', 'meter', 'NO_PUBLIC_ENTRY')
  idle()
  noPins()
})
