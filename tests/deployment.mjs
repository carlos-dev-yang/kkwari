// End-to-end deployment rehearsal on loopback only. The test certificate
// stays in a private temporary directory and is only trusted by the test CLI.
import assert from 'node:assert/strict'
import { createServer } from 'node:https'
import { request } from 'node:http'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { spawnCatalogue } from '../server/catalogue.mjs'
import { currentRelease } from '../publication/release.mjs'
import { handler } from '../publication/http.mjs'
import { noLeak, expected } from './publication/harness.mjs'

const run = promisify(execFile)
const dir = mkdtempSync(join(tmpdir(), 'kkwari-https-'))
const pem = join(dir, 'test.pem'),
  key = join(dir, 'test.key'),
  conf = join(dir, 'test.cnf')
const dbFile = join(dir, 'catalogue.db'),
  out = join(dir, 'releases')
const live = []
let svc,
  child,
  closed,
  apiCalls = 0
const env = { ...process.env }
for (const name of [
  'KKWARI_PUBLIC_ENDPOINT',
  'KKWARI_PUBLIC_TOKEN',
  'NODE_EXTRA_CA_CERTS',
  'NODE_TLS_REJECT_UNAUTHORIZED',
  'KKWARI_DEV_DIR',
])
  delete env[name]
const extra = { ...env, NODE_EXTRA_CA_CERTS: pem }
const stop = (server) =>
  new Promise((resolve) => {
    server.close(resolve)
    server.closeAllConnections()
  })
try {
  writeFileSync(
    conf,
    '[req]\ndistinguished_name=subject\nx509_extensions=ext\nprompt=no\n[subject]\nCN=127.0.0.1\n[ext]\nsubjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\n',
  )
  await run(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-keyout',
      key,
      '-out',
      pem,
      '-config',
      conf,
    ],
    { env },
  )
  const tls = { cert: readFileSync(pem), key: readFileSync(key) }
  const endpoint = async (onRequest) => {
    const server = createServer(tls, onRequest)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    live.push(server)
    return 'https://127.0.0.1:' + server.address().port
  }
  svc = await spawnCatalogue({ file: dbFile, scope: 'public' })
  const { connection } = svc
  let apiRedirect = false,
    followed = false
  const service = await endpoint((req, res) => {
    apiCalls++
    if (req.url !== '/read') {
      followed = true
      res.writeHead(404)
      return res.end()
    }
    if (apiRedirect) {
      res.writeHead(307, { location: '/unexpected' })
      return res.end()
    }
    const upstream = request(
      connection.url,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: req.headers.authorization,
        },
      },
      (reply) => {
        res.writeHead(reply.statusCode, { 'content-type': 'application/json' })
        reply.pipe(res)
      },
    )
    upstream.on('error', () => {
      res.writeHead(503)
      res.end()
    })
    req.pipe(upstream)
  })
  let serve, corrupt
  const origin = await endpoint((req, res) => {
    assert.equal(req.method, 'GET')
    assert.equal(req.headers.authorization, undefined)
    assert.equal(req.headers.cookie, undefined)
    if (corrupt && req.url.split('?')[0] === corrupt.route) {
      if (corrupt.kind === 'redirect') {
        res.writeHead(200)
        return res.end()
      }
      const end = res.end.bind(res)
      res.end = (bytes) => {
        if (corrupt.kind === 'header') res.removeHeader('Relay-Revision')
        if (corrupt.kind === 'catalogue')
          res.setHeader('Link', res.getHeader('Link').replace('rel="ai-catalog"', 'rel="missing"'))
        if (corrupt.kind === 'body') {
          bytes = Buffer.from(bytes)
          bytes[0] ^= 1
        }
        return end(bytes)
      }
    }
    return serve(req, res)
  })
  const credentials = { KKWARI_PUBLIC_ENDPOINT: service + '/read', KKWARI_PUBLIC_TOKEN: connection.key }
  const publish = (vars = extra, token = credentials.KKWARI_PUBLIC_TOKEN) =>
    run('./kkwari', ['docs', 'publish', '--origin', origin, '--out', out], {
      env: { ...vars, ...credentials, KKWARI_PUBLIC_TOKEN: token },
      timeout: 30000,
    })
  const verify = async (target) =>
    JSON.parse(
      (
        await run('./kkwari', ['docs', 'verify', '--origin', target, '--out', out], {
          env: { ...extra, ...credentials },
          timeout: 30000,
        })
      ).stdout,
    )
  const switched = () => readFileSync(join(out, 'current'), 'utf8').trim()
  const error = (code) => (e) => {
    noLeak(e.stdout, [connection.key, service])
    assert.equal(JSON.parse(e.stdout).error.code, code)
    return true
  }
  const published = await publish()
  noLeak(published.stdout, [connection.key, service])
  const original = JSON.parse(published.stdout).release
  assert.equal(apiCalls, 3)
  serve = handler(currentRelease(out))
  const ok = await verify(origin)
  assert.equal(ok.preview, false)
  assert.equal(ok.representations, 20)
  assert.equal(ok.pages, 5)
  assert.equal(ok.release, original.id)
  assert.equal(apiCalls, 3)
  const defects = [
    ['body', '/print/'],
    ['body', '/print/document.json'],
    ['header', '/en/print/'],
    ['catalogue', '/en/'],
    ['body', '/sitemap.xml'],
    ['redirect', '/quote/'],
    ['redirect', '/old-workshop/'],
  ]
  for (const [kind, route] of defects) {
    corrupt = { kind, route }
    await assert.rejects(verify(origin), (e) => {
      const value = JSON.parse(e.stdout)
      assert.ok(value.error.path.startsWith(route))
      return error('DEPLOYMENT_MISMATCH')(e)
    })
    corrupt = undefined
  }
  await assert.rejects(publish(env), error('SOURCE_UNAVAILABLE'))
  await assert.rejects(publish(extra, 'wrong-token'), error('SOURCE_UNAVAILABLE'))
  apiRedirect = true
  await assert.rejects(publish(), error('SOURCE_UNAVAILABLE'))
  assert.equal(followed, false)
  assert.equal(switched(), original.id)
  apiRedirect = false
  const db = new DatabaseSync(dbFile)
  db.prepare('update offers set unitKrw=? where vendorId=?').run(
    expected.changed.unitKrw,
    expected.changed.vendor,
  )
  db.close()
  const updated = JSON.parse((await publish()).stdout).release
  assert.notEqual(original.id, updated.id)
  await svc.close()
  svc = undefined
  await stop(live.shift())
  writeFileSync(join(out, 'current'), original.id + '\n')
  child = spawn(process.execPath, ['publication/portable.mjs', out], {
    cwd: original.dir,
    env: { PATH: env.PATH, PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  closed = once(child, 'exit')
  const lines = createInterface({ input: child.stdout })
  const next = () => once(lines, 'line', { signal: AbortSignal.timeout(5000) }).then(([line]) => line)
  const url = (await next()).split(' ').at(-1)
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/)
  const check = async (release, totals) => {
    const result = await verify(url)
    assert.ok(result.preview)
    assert.equal(result.release, release.id)
    const res = await fetch(url + '/print/document.json')
    assert.deepEqual(
      (await res.json()).rows.map((r) => r.totalKrw),
      totals,
    )
  }
  await check(
    original,
    expected.print.map((r) => r.totalKrw),
  )
  for (const release of [updated, original]) {
    const ack = next()
    writeFileSync(join(out, 'current'), release.id + '\n')
    child.kill('SIGHUP')
    assert.equal(await ack, 'kkwari release ' + release.id)
    await check(
      release,
      release === updated ? expected.changed.totals : expected.print.map((r) => r.totalKrw),
    )
  }
  console.log(
    JSON.stringify({
      ok: true,
      transport: 'local HTTPS, child-only trust',
      pages: ok.pages,
      representations: ok.representations,
      requestsPerProbe: ok.requests,
      files: ok.files,
      brokenDeploymentsRejected: defects.length,
      untrustedCertificateBlocked: true,
      unauthorizedBlocked: true,
      redirectFollowed: false,
      sourceOffline: true,
      switch: [28060, 28360, 28060],
    }),
  )
} finally {
  if (child) {
    child.kill('SIGTERM')
    await closed
  }
  for (const server of live) await stop(server)
  await svc?.close()
  rmSync(dir, { recursive: true, force: true })
}
