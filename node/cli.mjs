import { parseArgs } from 'node:util'
import { lines } from './lines.mjs'
import { local } from './paths.mjs'
import { engines, active, manifest, common } from './cores.mjs'
import { openLab } from './lab.mjs'
import { workspace } from '../runtime/workspace.mjs'
import { names, source, verify } from './scenarios.mjs'
import { prepare, validate } from './guard.mjs'
import { requireCases } from './checker.mjs'
import { toolsFor } from '../runtime/tools.mjs'
import { httpEffects, KkwariError } from '../runtime/host.mjs'
import { cliCall, parseLine } from '../adapters/cli.mjs'
import { mcpSession, serveStdio } from '../adapters/mcp.mjs'

const print = (value) => process.stdout.write(JSON.stringify(value) + '\n')
const pool = engines()
import { help } from './usage.mjs'
async function main() {
  const {
    values,
    positionals: [cmd, arg, body, ...more],
  } = parseArgs({
    allowPositionals: true,
    options: {
      module: { type: 'string' },
      target: { type: 'string' },
      scope: { type: 'string' },
      server: { type: 'string' },
      json: { type: 'boolean' },
      trace: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help || !cmd || cmd === 'help') {
    console.log(help)
    return
  }
  if (
    more.length ||
    (body !== undefined && cmd !== 'run') ||
    (arg !== undefined && !['describe', 'run', 'verify', 'replay'].includes(cmd))
  )
    throw new KkwariError('INVALID_ARGUMENT')
  if (local() && (values.target === 'wasm' || values.server)) throw new KkwariError('LOCAL_NATIVE_ONLY')
  if (values.target && !['native', 'wasm'].includes(values.target)) throw new KkwariError('UNKNOWN_TARGET')
  if ((values.server || values.scope) && !['run', 'batch'].includes(cmd))
    throw new KkwariError('INVALID_ARGUMENT')
  if (
    values.module !== undefined &&
    (!['mcp', 'tools'].includes(cmd) || !Object.hasOwn(manifest.modules, values.module))
  )
    throw new KkwariError('UNKNOWN_MODULE')
  const palette = values.module
    ? { ...manifest, commands: manifest.commands.filter((c) => c.module === values.module) }
    : manifest
  if (cmd === 'describe') {
    const spec = arg ? manifest.commands.find((c) => c.action === arg) : manifest
    if (!spec) throw new KkwariError('UNKNOWN_COMMAND')
    return print(spec)
  }
  if (cmd === 'tools') return print({ tools: toolsFor(palette, 'propose', active) })
  if (cmd === 'scenarios') return print(names())
  if (cmd === 'replay' || cmd === 'verify') {
    const targets = values.target ? [values.target] : local() ? ['native'] : ['native', 'wasm']
    const cases = arg ? [arg] : cmd === 'replay' ? ['last-seat'] : names()
    if (values.trace && cases.length !== 1) throw new KkwariError('SELECT_ONE_SCENARIO')
    const reports = []
    // Every byte of every document is checked before a single case runs.
    const sources = cases.map((name) => source(name))
    if (targets.includes('native')) prepare(sources.map((bytes) => ['document', bytes]))
    const documents = sources.map((bytes, i) => {
      try {
        const doc = validate('document', bytes, targets[0])
        if (targets.length === 2) {
          const other = validate('document', bytes, 'wasm')
          if (JSON.stringify(other) !== JSON.stringify(doc)) throw new KkwariError('DECODER_MISMATCH')
        }
        return doc
      } catch (e) {
        if (!arg && e.diagnostic) e.diagnostic.file = cases[i]
        throw e
      }
    })
    if (!arg && cmd === 'verify') {
      const all = cases.map((k, i) => [k, documents[i]])
      for (const id of Object.keys(manifest.modules)) requireCases(id, all)
    }
    for (const raw of documents) {
      const { report, trace } = await verify(pool, raw, targets)
      reports.push(report)
      if (!report.ok) process.exitCode = 1
      if (values.trace) print(trace)
      if (!values.json && !values.trace) {
        console.log(
          (report.ok ? 'PASS ' : 'FAIL ') +
            report.name +
            ' · ' +
            report.runs +
            ' runs · ' +
            report.phases.join(' → '),
        )
        if (!report.ok) print({ diff: report.diff, mismatches: report.mismatches })
      }
    }
    const summary = {
      ok: reports.every((r) => r.ok),
      cases: cases.length,
      runs: reports.reduce((n, r) => n + r.runs, 0),
    }
    if (values.json && !values.trace) print({ ...summary, reports })
    else if (!values.trace)
      console.log(summary.cases + ' scenarios · ' + summary.runs + ' comparisons · ' + targets.join(' + '))
    return
  }

  if (!['run', 'batch', 'mcp'].includes(cmd)) throw new KkwariError('UNKNOWN_COMMAND')
  const scope = values.scope ?? 'propose'
  if (!['public', 'propose', 'review'].includes(scope)) throw new KkwariError('INVALID_SCOPE')
  let command
  if (cmd === 'run') {
    if (!arg) throw new KkwariError('MISSING_ACTION')
    command = parseLine(
      '{"action":' + JSON.stringify(arg) + ',"input":' + (body === undefined ? '{}' : body) + '}',
      values.target ?? 'native',
    )
    if (!manifest.commands.find((c) => c.action === arg).scopes.includes(scope))
      throw new KkwariError('NOT_ALLOWED')
  }
  let perform
  let release
  if (values.server) {
    const url = new URL(values.server)
    if (url.hostname !== '127.0.0.1' || url.protocol !== 'http:' || url.username || url.password)
      throw new KkwariError('LOCAL_DEMO_ONLY')
    const response = await fetch(url.origin + '/lab/open', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scope, profile: active, wireId: manifest.wireId }),
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    })
    if (!response.ok) throw new KkwariError('SERVER_UNAVAILABLE')
    const { token } = await response.json()
    perform = httpEffects(url.origin + '/api/effect', { token })
    release = () =>
      fetch(url.origin + '/lab/close', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
        redirect: 'error',
        signal: AbortSignal.timeout(1000),
      }).catch(() => {})
  }
  const session = workspace(
    manifest,
    async () => (await openLab(pool, { scope, target: values.target, perform })).session,
  )
  try {
    if (cmd === 'mcp') return await serveStdio(mcpSession(session, palette, scope, active))
    if (cmd === 'run') {
      const view = await session.dispatch(command.action, command.input)
      print(common(view))
      if (view.code) process.exitCode = 1
      return
    }
    for await (const line of lines(process.stdin)) {
      try {
        if (line === null) throw new KkwariError('LIMIT')
        const view = await cliCall(session, line)
        print(common(view))
        if (view.code) process.exitCode = 1
      } catch (e) {
        print({ error: e.code ?? 'INVALID_INPUT', diagnostic: e.diagnostic, ...common(session.read()) })
        process.exitCode = 1
      }
    }
  } finally {
    await session.close()
    await release?.()
  }
}

try {
  await main()
} catch (error) {
  const code = error instanceof SyntaxError ? 'BAD_JSON' : (error.code ?? 'FAILED')
  if (error.diagnostic) print({ ok: false, cases: 0, runs: 0, effects: 0, error: error.diagnostic })
  else process.stderr.write(JSON.stringify({ error: code, hint: './kkwari help' }) + '\n')
  process.exitCode = 1
} finally {
  pool.close()
}
