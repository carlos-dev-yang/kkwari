import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { createHost, KkwariError } from '../runtime/host.mjs'
import { record } from '../runtime/trace.mjs'
import { compare } from '../node/lab.mjs'
import { engines, manifest } from '../node/cores.mjs'
import { fixtures } from '../backend/router.mjs'
import { failure } from '../backend/common.mjs'

// Loopback lab only. No authentication system or cross-device storage.
// Every call to open gets a new isolated mock service. The lab user can
// choose a simulated role, never the principal of a production service.
export function createApi() {
  const runs = new Map()
  const pool = engines()
  const reap = setInterval(() => {
    for (const [id, run] of runs) if (Date.now() - run.used > 20 * 60_000) drop(id)
  }, 60_000).unref()

  function drop(token) {
    const run = runs.get(token)
    runs.delete(token)
    run?.host?.close().catch(() => {})
  }

  function open({ scope, profile, mode = 'wasm' }) {
    if (!['public', 'propose', 'review'].includes(scope) || !['wasm', 'native'].includes(mode))
      throw new KkwariError('INVALID_INPUT')
    if (!manifest.profiles.some((item) => isDeepStrictEqual(item.profile, profile)))
      throw new KkwariError('INCOMPATIBLE')
    if (runs.size >= 256) throw new KkwariError('BUSY')
    const now = Date.now()
    const token = randomUUID()
    const service = fixtures(scope, { now })
    const run = { mode, scope, profile, used: now, busy: false }
    run.execute = (request, settings) => {
      const time = Date.now()
      service.advance(Math.max(0, time - run.used))
      run.used = time
      const command = manifest.commands.find((c) => c.action === request?.action)
      if (!command || command.access === 'local') return failure('INVALID_INPUT')
      if (!profile.writes && command.access === 'write') return failure('INCOMPATIBLE')
      return service.handle(request, settings)
    }
    if (mode === 'native') {
      run.host = createHost({
        core: pool.create('native'),
        strictEffects: true,
        perform: ({ action, input }) => run.execute({ action, input }, run.settings),
        observe: (event, frame) => run.publish({ view: frame.view, entry: record(event, frame) }),
      })
    }
    runs.set(token, run)
    return { token, engineVersion: manifest.engineVersion }
  }

  async function send(run, body, write) {
    if (!run.host || run.busy) throw new KkwariError('BUSY')
    const { event, settings } = body
    if (
      event?.type === 'open' &&
      (event.scope !== run.scope || !isDeepStrictEqual(event.profile, run.profile))
    ) {
      throw new KkwariError('FORBIDDEN')
    }
    run.busy = true
    run.publish = write
    run.settings = settings
    try {
      await run.host.send(event, () => {})
      write({ done: true })
    } finally {
      run.busy = false
      run.publish = null
    }
  }

  return {
    async post(path, body, write) {
      if (path === '/lab/open') return open(body)
      if (path === '/lab/compare') {
        // Offline replay consumes only supplied observations. It can never
        // dispatch a request to the real service.
        const { ok, results } = await compare(pool, body)
        return {
          ok,
          results: results.map(({ channel, target, ok, diff }) => ({ channel, target, ok, diff })),
        }
      }
      const run = runs.get(body.token)
      if (!run) throw new KkwariError('FORBIDDEN')
      if (path === '/lab/close') {
        drop(body.token)
        return { closed: true }
      }
      if (path === '/engine/send') return send(run, body, write)
      if (['/api/effect', '/api/booking'].includes(path) && run.mode === 'wasm')
        return run.execute(body.request, body.settings)
      throw new KkwariError('NOT_FOUND')
    },
    close() {
      clearInterval(reap)
      for (const token of runs.keys()) drop(token)
      pool.close()
    },
  }
}
