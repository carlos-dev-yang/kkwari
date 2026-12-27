// Verification always starts a copy with only the deployment files present.
// The server cannot read a feature, workspace, npm dependency or test fixture.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'

export function deployment(app) {
  const dir = mkdtempSync(join(tmpdir(), 'print club · 배포 '))
  const db = join(dir, 'ledger.json')
  let child
  async function stop() {
    if (!child) return
    const proc = child
    child = null
    if (proc.exitCode !== null || proc.signalCode) return
    const quit = once(proc, 'close')
    proc.kill('SIGTERM')
    const timeout = setTimeout(() => proc.kill('SIGKILL'), 6000)
    try {
      const [code, signal] = await quit
      assert.equal(code, 0, 'Go shutdown: ' + (signal ?? code))
    } finally {
      clearTimeout(timeout)
    }
  }
  return {
    async start() {
      assert(!child)
      for (const file of ['web', 'dist/kkwari', 'club'])
        cpSync(join(app, file), join(dir, file), { recursive: true, dereference: false })
      child = spawn(join(dir, 'club'), ['-addr', '127.0.0.1:0', '-data', db], {
        cwd: dir,
        env: { HOME: dir, PATH: '' },
        stdio: ['ignore', 'pipe', 'inherit'],
      })
      const output = createInterface({ input: child.stdout })
      const timed = AbortSignal.timeout(10000)
      const [line] = await Promise.race([
        once(output, 'line', { signal: timed }),
        once(child, 'exit', { signal: timed }).then(([code]) => {
          throw Error('Go exited at startup: ' + code)
        }),
      ])
      const { url, codes } = JSON.parse(line)
      assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/?$/)
      assert.deepEqual(Object.keys(codes).sort(), ['curator', 'jun', 'mina'])
      const server = child
      return {
        url: new URL(url).origin, codes, ledger: () => JSON.parse(readFileSync(db, 'utf8')),
        pauseServer: () => assert(server.kill('SIGSTOP')),
        resumeServer: () => assert(server.kill('SIGCONT')),
      }
    },
    stop,
    async close() {
      try {
        await stop()
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    },
  }
}
