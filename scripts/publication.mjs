import { publicationCredentials } from '../node/env.mjs'
import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { root } from '../node/paths.mjs'
import { compile, compilePublicWasm } from './compile.mjs'
import { compilePlan, describePublication } from '../publication/plan.mjs'
import { fail } from '../publication/core.mjs'
import { plainText } from '../publication/render/format.mjs'

const started = performance.now()
const author = process.argv[2] === 'docs'
const sampleOrigin = 'https://relay.example'
const options = Object.fromEntries(
  ['origin', 'out', 'port', 'mode', 'format', 'target', 'source', 'database'].map((name) => [
    name,
    { type: 'string' },
  ]),
)
const print = (data) => process.stdout.write(JSON.stringify(data) + '\n')

async function main() {
  const {
    positionals: [cmd, id, ...rest],
    values: v,
  } = parseArgs({
    args: process.argv.slice(author ? 3 : 2),
    allowPositionals: true,
    options: { ...options, brief: { type: 'boolean' }, json: { type: 'boolean' } },
  })
  const allowed = {
    verify: ['origin', 'out', 'json'],
    describe: ['json'],
    context: ['source'],
    check: ['source', 'brief', 'json', 'target'],
    read: ['source', 'format', 'target', 'origin', 'database'],
    publish: ['source', 'origin', 'out', 'target', 'database'],
    serve: ['source', 'origin', 'port', 'target', 'mode', 'database'],
  }
  if (
    !Object.hasOwn(allowed, cmd) ||
    rest.length ||
    Object.keys(v).some((k) => !allowed[cmd].includes(k)) ||
    (Boolean(id) && !['read', 'context', 'check', 'describe'].includes(cmd)) ||
    (!id && ['read', 'context'].includes(cmd))
  )
    fail('INVALID_ARGUMENT', '$', './kkwari help')
  if (!['json', 'text', 'html', 'markdown'].includes(v.format ?? 'json')) fail('INVALID_FORMAT')
  if (cmd === 'verify') {
    const { verifyDeployment } = await import('../publication/probe.mjs')
    return print(await verifyDeployment(resolve(v.out ?? root + 'dist/public'), v.origin))
  }
  const built = author ? compile(undefined, started, { publication: true }) : {}
  if (cmd === 'describe') {
    const desc = describePublication()
    if (!id) return print({ ok: true, ...desc })
    const schema = ['site', 'page'].includes(id)
      ? desc[id]
      : Object.hasOwn(desc.reads, id)
        ? desc.reads[id]
        : null
    if (!schema)
      fail('UNKNOWN_SCHEMA', '$.schema', ['site', 'page', ...Object.keys(desc.reads)].join(', '))
    return print({ ok: true, protocol: desc.protocol, schema })
  }
  const plan = compilePlan(v.source ? resolve(v.source) : root + 'publication')
  if (id && !Object.hasOwn(plan.pages, id))
    fail('UNKNOWN_PAGE', '$.pages', Object.keys(plan.pages).join(', '))
  if (cmd === 'context') {
    const page = plan.pages[id],
      read = plan.reads[page.read]
    const { action, contract, fields, inputs } = read ?? {}
    return print({
      ok: true,
      page,
      file: 'pages/' + id + '.json',
      ...(read
        ? { source: { file: 'reads/' + page.read + '.json', action, contract, fields, inputs } }
        : {}),
      describe: './kkwari docs describe ' + (action ?? 'page'),
      related: [...page.links, ...page.translations],
      check: './kkwari docs check ' + id + ' --brief',
      inspect: './kkwari docs read ' + id,
      full: 'npm run verify',
    })
  }
  const { connectPublic, servePublic } = await import('../server/public.mjs')
  // Verification always uses an isolated backend, even on a production CI host.
  const api = (author && cmd !== 'check') || cmd === 'serve' ? publicationCredentials() : {}
  if (cmd === 'publish' && api.endpoint && !v.origin) fail('ORIGIN_REQUIRED', '$.origin')
  const client = author && v.target === 'wasm' ? compilePublicWasm() : undefined
  const wasmModule = client?.wasm
  if (client) {
    built.wasmBuildMs = client.ms
    built.rebuilt ||= client.rebuilt
  }
  const config = { ...api, wasmModule, target: v.target, database: v.database, verify: cmd === 'check' }
  if (cmd === 'serve') {
    const mode = v.mode ?? 'hybrid'
    const raw = v.port ?? process.env.PORT ?? '4180'
    if (!/^(?:0|[1-9]\d{0,4})$/.test(raw) || Number(raw) > 65535) fail('INVALID_PORT')
    const app = await servePublic(plan, { ...config, mode, port: Number(raw), origin: v.origin })
    console.log('kkwari Public · ' + mode + '  ' + app.url + '/print/')
    let closing = false
    for (const signal of ['SIGINT', 'SIGTERM'])
      process.once(signal, async () => {
        if (!closing) {
          closing = true
          await app.close()
        }
      })
    return
  }
  const conn = await connectPublic(plan, config)
  const origin = v.origin ?? sampleOrigin
  try {
    const snapshot = await conn.build(origin, 'static', id)
    if (cmd === 'read') {
      const page = plan.pages[id]
      const doc = await snapshot.get(id)
      if (v.format === 'text') process.stdout.write(plainText(doc))
      else if (v.format === 'markdown') process.stdout.write(snapshot.files.get(page.path + 'index.md'))
      else if (v.format === 'html') process.stdout.write(snapshot.files.get(page.path))
      else print(doc)
      return
    }
    const release =
      cmd === 'publish'
        ? (await import('../publication/publish.mjs')).publish(snapshot, v.out)
        : undefined
    const keys = id ? [id] : Object.keys(plan.pages)
    const docs = await Promise.all(keys.map((key) => snapshot.get(key)))
    print({
      ok: true,
      ...built,
      target: v.target ?? 'native',
      pages: keys.length,
      inspected: docs.map((d) => new URL(d.url).pathname),
      reads: conn.source.reads,
      ...(v.brief ? {} : { revisions: docs.map((d) => d.revision) }),
      release,
      elapsedMs: Math.round(performance.now() - started),
    })
  } finally {
    await conn.close()
  }
}
try {
  await main()
} catch (e) {
  print({
    ok: false,
    error: e.diagnostic ?? { code: e.code ?? 'PUBLICATION_FAILED' },
    elapsedMs: Math.round(performance.now() - started),
  })
  process.exitCode = 1
}
