// Run after npm run build at the root of kkwari. Arguments are explicit. No fallback or silent retries.
import { mkdtempSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { compileWebKit } from './compile.mjs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { root } from '../../../node/paths.mjs'
import assert from 'node:assert/strict'
import { fingerprint } from '../../../scripts/client/fingerprint.mjs'
const base = dirname(fileURLToPath(import.meta.url))
const start = performance.now()
const elapsed = () => Math.round(performance.now() - start)
const args = process.argv.slice(2)
const targets = args.length ? args : ['chromium']
const allowed = ['chromium', 'webkit', 'firefox']
if (process.platform === 'darwin') allowed.push('installed-firefox', 'system-wk')
assert.ok(
  targets.every((b) => allowed.includes(b)) && new Set(targets).size === targets.length,
  'Use distinct choices from ' + allowed.join(' '),
)
const product = fingerprint(root)
const data = { ok: false, product, results: [] }
let tmp
try {
  if (targets.includes('system-wk')) {
    tmp = mkdtempSync(join(tmpdir(), 'kkwari-wk-check-'))
    process.env.KKWARI_WK_HELPER = compileWebKit(tmp)
  }
  data.preparationMs = elapsed()
  data.results = await Promise.all(
    targets.map(
      (name) =>
        new Promise((done) => {
          const processTest = spawn(process.execPath, [join(base, 'signal.mjs'), name], {
            stdio: ['ignore', 'pipe', 'inherit'],
          })
          let bytes = ''
          processTest.stdout.setEncoding('utf8')
          processTest.stdout.on('data', (d) => {
            bytes += d
          })
          processTest.on('close', (code) => {
            try {
              const r = JSON.parse(bytes)
              done({
                name,
                ok: code === 0 && r.ok === true && r.site === product.site && r.go === product.go,
                pages: r.pages.length,
                remountRequests: r.remountRequests,
                sameTasks: r.sameTasks,
                methods: r.vote?.methods,
                saved: r.vote?.saved,
                version: r.version,
                ms: r.wallMs,
                local: r.local,
                order: r.order,
                receipt: r.vote?.receipt,
                latest: r.vote?.current,
                console: r.console?.length,
                error: r.error,
                failedAt: r.failedAt,
              })
            } catch {
              done({ name, ok: false, error: 'no result', code })
            }
          })
          processTest.on('error', (e) => done({ name, ok: false, error: e.message }))
        }),
    ),
  )
  data.executionMs = elapsed() - data.preparationMs
  assert.deepEqual(fingerprint(root), product, 'A build changed during tests')
  data.ok = data.results.every((r) => r.ok)
} finally {
  if (tmp) rmSync(tmp, { recursive: true, force: true })
  data.ms = elapsed()
  console.log(JSON.stringify(data, null, 2))
  if (!data.ok) process.exitCode = 1
}
