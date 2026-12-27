import { randomUUID } from 'node:crypto'
import { active, common, engines, manifest } from '../node/cores.mjs'
import { createHost, KkwariError, serviceEffects } from '../runtime/host.mjs'
import { validate } from '../node/guard.mjs'
import { toolsFor } from '../runtime/tools.mjs'
import { presentation } from './presentation.mjs'
import { render } from '../dist/studio/server.mjs'
import workerBinding from '../dist/studio/worker.json' with { type: 'json' }

const commands = manifest.commands.filter((c) => c.module === 'press')
const fields = commands.find((c) => c.action === 'press.estimate').inputSchema.properties
const start = { action: 'press.estimate', input: { copies: 101, inks: 2 } }
function next(view) {
  return commands
    .filter((c) => view.actions.includes(c.action))
    .map(({ action, description, inputSchema }) => ({ action, description, inputSchema }))
}
const publicFrame = ({ view, effect }) => ({
  view: { ...common(view), stamp: view.stamp },
  trace: {
    revision: view.stamp.revision,
    phase: view.phase,
    request: effect?.action ?? null,
    afterMs: effect?.afterMs ?? null,
  },
})

export function createStudio({ scope, key, url }, { now = Date.now, max = 256, ttl = 1200000 } = {}) {
  const perform = serviceEffects(url, { authorization: 'Bearer ' + key })
  const pool = engines()
  const runs = new Map()
  function drop(token) {
    const run = runs.get(token)
    runs.delete(token)
    run?.controller?.abort()
    return run?.host?.close().catch(() => {})
  }
  function sweep() {
    for (const [token, run] of runs) if (!run.busy && now() - run.used >= ttl) drop(token)
  }
  const timer = setInterval(sweep, 60_000).unref()

  async function initial(worker) {
    sweep()
    if (runs.size >= max) throw new KkwariError('BUSY')
    const token = randomUUID()
    if (worker) {
      runs.set(token, { used: now(), busy: false, controller: new AbortController() })
      const { outputSchema } = toolsFor(manifest, scope, active).find((t) => t.name === 'press_estimate')
      return {
        runtime: 'worker',
        token,
        scope,
        profile: active,
        wireId: workerBinding.wireId,
        outputSchema,
        start,
        close: '/studio/close',
        trace: [],
      }
    }
    const trace = []
    const run = { busy: true, used: now() }
    run.host = createHost({
      core: pool.create('native'),
      perform,
      observe: (_, frame) => {
        const entry = publicFrame(frame)
        run.current = entry.view
        // Initial and subsequent frames share a strict public projection.
        if (run.publish) run.publish({ ...entry, commands: next(entry.view) })
        else trace.push(entry.trace)
      },
    })
    runs.set(token, run)
    try {
      await run.host.send(
        { type: 'open', generation: randomUUID(), scope, profile: active, wireId: manifest.wireId },
        () => {},
      )
      await run.host.send({ type: 'dispatch', stamp: run.current.stamp, ...start }, () => {})
      const view = run.current
      return {
        runtime: 'native',
        token,
        view,
        trace,
        send: '/studio/send',
        close: '/studio/close',
        commands: next(view),
      }
    } catch (error) {
      await drop(token)
      throw error
    } finally {
      run.busy = false
      run.used = now()
    }
  }
  return {
    async get(req, res, origin) {
      res.setHeader('Vary', 'Accept, User-Agent')
      const renderer = presentation(req.headers)
      if (!renderer) {
        res.statusCode = 406
        return res.end()
      }
      res.setHeader('X-Relay-Renderer', renderer)
      res.setHeader(
        'Content-Type',
        (renderer === 'json' ? 'application/json' : 'text/html') + '; charset=utf-8',
      )
      // WebKit styles its JSON viewer. Firefox requests the default icon.
      // Only the lab server's known icon URL may load. No script or API access.
      if (renderer === 'json')
        res.setHeader(
          'Content-Security-Policy',
          `default-src 'none'; img-src ${origin}/favicon.ico; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        )
      if (req.method === 'HEAD') return res.end()
      const worker =
        renderer !== 'json' && new URL(req.url, 'http://localhost').searchParams.get('engine') === 'worker'
      const state = await initial(worker)
      if (res.destroyed) return drop(state.token)
      try {
        const body =
          renderer === 'json' ? JSON.stringify(state) : await render(renderer, { ...state, fields })
        res.end(body)
      } catch (e) {
        await drop(state.token)
        throw e
      }
    },
    async post(path, body, write) {
      sweep()
      const { token, event } = body
      const run = runs.get(token)
      if (!run) throw new KkwariError('FORBIDDEN')
      if (path === '/studio/close') {
        await drop(token)
        return { closed: true }
      }
      if (run.busy) throw new KkwariError('BUSY')
      if (path === '/studio/effect') {
        const { request } = body
        if (!run.controller || !commands.some((c) => c.action === request.action && c.scopes.includes(scope)))
          throw new KkwariError('FORBIDDEN')
        run.busy = true
        try {
          // The worker, like any API consumer, can inspect the price book.
          // Service credentials and final decisions stay behind this boundary.
          const raw = await perform(request, run.controller.signal)
          return validate('json', raw)
        } catch (e) {
          return {
            kind: 'failure',
            code: e.diagnostic ? 'INVALID_RESPONSE' : e.code === 'FORBIDDEN' ? 'FORBIDDEN' : 'TRANSPORT',
          }
        } finally {
          run.busy = false
          run.used = now()
        }
      }
      if (!run.host || !commands.some((c) => c.action === event.action)) throw new KkwariError('FORBIDDEN')
      run.busy = true
      run.publish = write
      try {
        await run.host.send(event, () => {})
        write({ done: true })
      } finally {
        run.busy = false
        run.used = now()
        run.publish = null
      }
    },
    async close() {
      clearInterval(timer)
      await Promise.all([...runs.keys()].map(drop))
      pool.close()
    },
  }
}
