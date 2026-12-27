// An external npm client. Only the archive and this app's own requirements
// cross the installation boundary. The Worker and native tests share the app.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { archiveName } from '../../../scripts/framework/release.mjs'
import { block } from '../../../scripts/framework/guides.mjs'

const archive = resolve(import.meta.dirname, '../../../dist/framework', archiveName)
const forbidden = /auditScore|counterNote|auditOnly|meter\.audit|513424|ignitionText|Operator score|internal recount/

function addAuditFields({ read, write }) {
  // A third action and one column require a grant. A second value is
  // omitted even from that role. Both are present in the raw Rust output.
  const prefix = 'engine/features/meter/'
  const contract = JSON.parse(read(prefix + 'contract.json'))
  contract.view.grants = ['auditOnly']
  contract.view.columns.push({
    path: 'auditScore', grant: 'auditOnly', unit: 'count', en: 'Operator score', ko: '관리자 점수',
  })
  contract.view.omit.push('counterNote')
  contract.output.auditScore = [1, 999999]
  contract.output.counterNote = 'text:24'
  contract.commands.push({
    id: 'Audit', action: 'meter.audit', access: 'local', scopes: ['review'], grant: 'auditOnly',
    from: ['counted'], input: {}, description: 'An internal recount',
  })
  write(prefix + 'contract.json', contract)
  write(prefix + 'mod.rs', read(prefix + 'mod.rs')
    .replace('match cmd {', 'match cmd {\n            Command::Audit {} => (),')
    .replace('meter_count: Some(self.count),',
      'meter_count: Some(self.count), audit_score: Some(513424), counter_note: Some("ignitionText".into()),'))
  // Intermediate expectations include the full result before public field filtering.
  const addCase = JSON.parse(read(prefix + 'cases/add.json'))
  Object.assign(addCase.steps[1].expect, { auditScore: 513424, counterNote: 'ignitionText' })
  write(prefix + 'cases/add.json', addCase)
  write(prefix + 'cases/audit.json', {
    name: 'Audit the tally', scope: 'review',
    steps: [{ action: 'meter.add', input: { amount: 2 } }, { action: 'meter.audit' }],
    expect: { phases: ['blank', 'counted', 'counted'], effects: [], meterCount: 2,
      auditScore: 513424, counterNote: 'ignitionText' },
  })
  write(prefix + 'views.json', [
    { case: 'add', step: 1, scope: 'public', grants: [], fields: ['meterCount'], actions: ['meter.add', 'meter.clear'] },
    { case: 'audit', step: 2, scope: 'review', grants: ['auditOnly'],
      fields: ['meterCount', 'auditScore'], actions: ['meter.add', 'meter.clear', 'meter.audit'] },
  ])
}

export function install(t, prepare = addAuditFields) {
  const cwd = mkdtempSync(join(tmpdir(), 'kkwari local app '))
  const file = (name) => join(cwd, name)
  const binary = file('node_modules/.bin/kkwari')
  const write = (name, data) => writeFileSync(file(name), typeof data === 'string' ? data : JSON.stringify(data))
  const read = (name) => readFileSync(file(name), 'utf8')
  const env = { ...process.env, KKWARI_APP_ONLY: 'stock' }
  const children = new Set()
  t.after(async () => {
    for (const child of children) child.kill()
    await Promise.all([...children].map((child) => once(child, 'close')))
    rmSync(cwd, { recursive: true, force: true })
  })
  function run(command, args, code = 0) {
    const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout: 180000 })
    assert.ifError(result.error)
    assert.equal(result.status, code, [args.join(' '), result.stdout, result.stderr].join('\n').slice(0, 1500))
    return result
  }
  const cli = (...args) => JSON.parse(run(binary, args).stdout)
  write('package.json', { name: 'local-app', private: true })
  run('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--save-dev', archive])
  cli('init')
  cli('new', 'meter')

  prepare({ read, write })

  function refuses(mode, feature, code, ...options) {
    const { stdout, stderr } = run(binary, [mode, feature, ...options], 1)
    assert.equal(stdout, '')
    assert.doesNotMatch(stderr, forbidden)
    assert.equal(JSON.parse(stderr).error.code, code, stderr)
  }

  function malformed(...args) {
    const { stdout, stderr } = run(binary, args, 1)
    assert.doesNotMatch(stdout + stderr, forbidden)
    assert.equal(JSON.parse(stdout || stderr).error.code, 'INVALID_ARGUMENT')
  }

  function example() {
    const guide = resolve(import.meta.dirname, '../../../docs/framework/headless')
    const code = (suffix) => block(guide + suffix, 'js', 'createInterface')
    assert.equal(code('.md'), code('.ko.md'))
    write('count.mjs', code('.md'))
    assert.equal(run(process.execPath, ['count.mjs']).stdout.trim(), '3')
  }

  function start(mode) {
    const child = spawn(binary, [mode, 'meter'], { cwd, env, timeout: 180000 })
    children.add(child)
    let stderr = ''
    child.stderr.setEncoding('utf8').on('data', (s) => { stderr += s })
    const closed = once(child, 'close').finally(() => children.delete(child))
    const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    async function receive() {
      const line = await output.next()
      assert.ok(!line.done, 'Unexpected EOF ' + stderr)
      assert.doesNotMatch(line.value, forbidden)
      return JSON.parse(line.value)
    }
    const send = (value) => child.stdin.write(JSON.stringify(value) + '\n')
    const ask = (message) => {
      send(message)
      return receive()
    }
    async function rpc(id, method, params) {
      const reply = await ask({ jsonrpc: '2.0', id, method, params })
      assert.equal(reply.id, id)
      assert.equal(reply.jsonrpc, '2.0')
      return reply
    }
    async function call(id, name, args, failed = false) {
      const { result, error } = await rpc(id, 'tools/call', { name, arguments: args })
      assert.equal(error, undefined)
      assert.equal(result.isError, failed, JSON.stringify(result))
      assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(result.structuredContent) }])
      return result.structuredContent
    }
    return {
      child, receive, send, ask, rpc, call,
      async initialize() {
        const { result } = await rpc(0, 'initialize', {
          protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'agent', version: '1' },
        })
        assert.equal(result.protocolVersion, '2025-11-25')
        assert.deepEqual(result.capabilities, { tools: { listChanged: false } })
        send({ jsonrpc: '2.0', method: 'notifications/initialized' })
      },
      async finish(code = 0, diagnostic) {
        child.stdin.end()
        assert.deepEqual(await closed, [code, null], stderr)
        assert.doesNotMatch(stderr, forbidden)
        if (diagnostic) assert.deepEqual(JSON.parse(stderr), { error: { code: diagnostic } })
        else assert.equal(stderr, '')
        assert.equal((await output.next()).done, true)
      },
    }
  }
  return { file, cli, read, write, refuses, malformed, start, example }
}

const object = (properties) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
})

export function checkView(view, count) {
  const { revision, ...remaining } = view
  assert.ok(typeof revision === 'string' && revision)
  const actions = []
  if (count !== 10000) actions.push({
    action: 'meter.add', access: 'local', description: 'Add an amount up to a total of 10000.',
    inputSchema: object({ amount: { type: 'integer', minimum: 1, maximum: 10000 } }),
  })
  if (count !== undefined) actions.push({
    action: 'meter.clear', access: 'local', description: 'Reset the current count.', inputSchema: object({}),
  })
  assert.deepEqual(remaining, {
    protocol: 'kkwari.view/1', busy: false, lang: 'en',
    columns: count === undefined ? [] : [{ name: 'meterCount', label: 'Total', unit: 'count' }],
    rows: count === undefined ? [] : [{ meterCount: count }],
    actions,
  })
  return remaining
}

export const add = (view, amount) => ({ revision: view.revision, action: 'meter.add', input: { amount } })
