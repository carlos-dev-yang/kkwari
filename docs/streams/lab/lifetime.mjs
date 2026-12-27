// Test like a local terminal on macOS and Linux. Only signal the new,
// isolated process group created by this test, never a running demo.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { openNodeStream } from '../../../node/live-link.mjs'
import { until, row, send } from '../../../tests/realtime/helper.mjs'

async function test(phase) {
  const temp = mkdtempSync(join(tmpdir(), 'kkwari-signal-'))
  const owned = () => readdirSync(temp).filter((x) => x.startsWith('kkwari-lab-'))
  const server = spawn(
    process.execPath,
    [fileURLToPath(new URL('serve.mjs', import.meta.url)), '--temporary'],
    {
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, TMPDIR: temp },
    },
  )
  assert.ok(server.pid > 1 && server.pid !== process.pid)
  const exited = once(server, 'exit')
  let stderr = ''
  server.stderr.on('data', (s) => (stderr += s))
  function interrupt(signal) {
    if (server.exitCode === null && server.signalCode === null) process.kill(-server.pid, signal)
  }
  const readers = []
  try {
    const lines = createInterface({ input: server.stdout })
    const [banner] = await Promise.race([
      once(lines, 'line'),
      exited.then(() => {
        throw Error(stderr || 'early exit')
      }),
    ])
    lines.close()
    const origin = new URL(banner.split(' ').at(-1)).origin
    assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
    const terminals = {}
    const opening = ['ws', 'sse'].map((transport) =>
      openNodeStream({
        origin,
        transport,
        retries: 0,
        trace(ev) {
          if (ev.kind === 'end') terminals[transport] = ev.code
        },
      }).then((r) => {
        readers.push(r)
        return r.controller
      }),
    )
    const pending = Promise.allSettled(opening)
    const writes = []
    if (phase === 'opening') {
      await until(() => owned().length > 0, 'temporary folder')
    } else if (phase === 'submitted') {
      const controllers = await Promise.all(opening)
      for (const c of controllers)
        writes.push(
          send(c, 'cast', { sku: 'blue' }).then(
            () => 'unexpected success',
            (e) => e.code,
          ),
        )
      await until(() => controllers.every((c) => row(c)?.total === 2), 'a committed submission')
      assert.equal(owned().length, 2)
    }
    interrupt('SIGINT')
    await until(() => server.exitCode !== null || server.signalCode !== null, 'server shutdown', 9000)
    assert.deepEqual(await exited, [0, null], stderr)
    await pending
    const outcomes = await Promise.all(writes)
    for (const [index, outcome] of outcomes.entries()) {
      const terminal = terminals[['ws', 'sse'][index]]
      // No successful receipt came back. Preserve an explicit terminal end
      // frame, and mark a lost write as unknown if the stream broke first.
      assert.ok(['CLOSED', 'DISCONNECTED', 'UNAVAILABLE'].includes(terminal), terminal)
      assert.equal(outcome, terminal === 'CLOSED' ? 'CLOSED' : 'RESULT_UNKNOWN')
    }
    for (const r of readers) {
      const view = r.controller.getSnapshot()
      assert.deepEqual(view.rows, [])
      assert.deepEqual(view.actions, [])
    }
    assert.deepEqual(owned(), [])
    assert.equal(stderr, '')
    console.log(phase, 'Ctrl+C clean, no remaining temporary stores', outcomes)
  } finally {
    interrupt('SIGKILL')
    await exited
    await Promise.allSettled(readers.map((r) => r.close()))
    rmSync(temp, { force: true, recursive: true })
  }
}
await test('opening')
await test('submitted')
