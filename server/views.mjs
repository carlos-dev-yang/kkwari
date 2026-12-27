// Same-origin, application-facing view transport. resolve() returns the
// currently authorized host context, stable only for that actor AND purpose.
// Replacing it or aborting its signal invalidates all outstanding offers.
import { randomUUID } from 'node:crypto'
import { readBody, readBytes } from './io.mjs'
import { resolveIntent } from '../adapters/intents.mjs'
import { KkwariError } from '../runtime/host.mjs'
import { eventFrames } from './stream.mjs'
import { serveStream } from '../runtime/publisher.mjs'
import { validate } from '../node/guard.mjs'
import { intentLimit, streamProtocol as protocol } from '../runtime/stream.mjs'

function httpFrames(res) {
  return {
    ready: () => !res.destroyed && !res.writableEnded && res.writableLength <= 1024 * 1024,
    onClose: (stop) => res.once('close', stop),
    start: () => res.writeHead(200, { 'content-type': 'application/x-ndjson', 'x-accel-buffering': 'no' }),
    write: (packet) => res.write(packet),
    end(code) {
      if (res.destroyed || res.writableEnded) return
      if (!res.headersSent) return res.writeHead(code === 'UNAVAILABLE' ? 503 : 403).end()
      res.end(JSON.stringify({ error: code }) + '\n')
    },
  }
}

export function viewBridge(resolve, { limit = 64, ttl = 900000, decode, beforeResult } = {}) {
  const connections = new Map()
  let closed = false
  function drop(id, code) {
    const run = connections.get(id)
    if (!run) return
    connections.delete(id)
    clearTimeout(run.timer)
    run.context.signal.removeEventListener('abort', run.revoke)
    run.unsubscribe?.()
    if (run.stream) run.stream.end(code)
    else if (run.transport !== 'legacy' && run.frames.ready()) {
      // An upstream outage can prevent creation of the first task. Keep
      // this retryable error in the very same frame protocol on WS and SSE.
      try {
        run.frames.start()
        run.frames.write(JSON.stringify({ protocol, id, seq: 1, kind: 'end', code }), id + '/1')
      } finally {
        run.frames.end()
      }
    } else run.frames.end(code)
    return run.owner?.close()
  }
  // One registry owns all transports. The chosen path fixes which command
  // channel is permitted for the entire lifetime of a connection.
  async function connect(req, frames, context, transport = 'legacy') {
    if (closed || !context || context.signal.aborted || context !== resolve(req) || !frames.ready())
      throw new KkwariError('FORBIDDEN')
    if (connections.size >= limit) throw new KkwariError('BUSY')
    const id = randomUUID()
    const revoke = () => {
      Promise.resolve(drop(id, 'FORBIDDEN')).catch(() => {})
    }
    const run = { context, frames, revoke, transport }
    connections.set(id, run)
    run.timer = setTimeout(() => {
      Promise.resolve(drop(id, 'EXPIRED')).catch(() => {})
    }, ttl).unref()
    context.signal.addEventListener('abort', revoke, { once: true })
    frames.onClose(revoke)
    try {
      const owner = await context.open()
      if (!connections.has(id) || !frames.ready() || context.signal.aborted || resolve(req) !== context) {
        revoke()
        return await owner.close()
      }
      run.owner = owner
      if (transport !== 'legacy') {
        run.stream = serveStream({
          id,
          owner,
          frames,
          decode: decode ?? validate,
          beforeResult,
          authorized: () =>
            connections.get(id) === run && !context.signal.aborted && resolve(req) === context,
          drop: (code) => {
            Promise.resolve(drop(id, code)).catch(() => {})
          },
        })
        run.stream.start()
        return
      }
      frames.start()
      function push(first = false) {
        if (!frames.ready() || context.signal.aborted) return revoke()
        const view = owner.controller.getSnapshot()
        if (!view.revision) return revoke()
        frames.write(JSON.stringify(first ? { id, view } : { view }) + '\n')
      }
      run.unsubscribe = owner.controller.subscribe(push)
      push(true)
    } catch (e) {
      await drop(id, e.code === 'FORBIDDEN' ? 'FORBIDDEN' : 'UNAVAILABLE')
    }
  }
  return {
    // Upgrade path and origin are checked before the host accepts a socket.
    // No body, query, actor or credential from a client is accepted here.
    async subscribe(req, frames, origin, duplex = false) {
      if (req.method !== 'GET' || req.headers.host !== new URL(origin).host || req.headers.origin !== origin)
        throw new KkwariError('FORBIDDEN')
      return connect(req, frames, resolve(req), duplex ? 'ws' : 'legacy')
    },
    async handle(req, res, origin) {
      res.setHeader('Cache-Control', 'private, no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('X-Robots-Tag', 'noindex')
      const send = (status, obj) => {
        if (!res.headersSent && !res.destroyed) {
          res.writeHead(status, { 'content-type': 'application/json' })
          res.end(JSON.stringify(obj))
        }
      }
      try {
        if (!closed && req.url === '/view/stream' && req.method === 'GET') {
          const same =
            req.headers.origin === undefined
              ? req.headers['sec-fetch-site'] === 'same-origin'
              : req.headers.origin === origin
          if (
            !same ||
            req.headers.host !== new URL(origin).host ||
            !req.headers.accept?.split(',').some((t) => t.trim() === 'text/event-stream') ||
            (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') ||
            req.headers['transfer-encoding'] ||
            req.headers['content-length']
          )
            throw new KkwariError('FORBIDDEN')
          return await connect(req, eventFrames(res), resolve(req), 'sse')
        }
        if (
          closed ||
          req.method !== 'POST' ||
          req.headers.host !== new URL(origin).host ||
          req.headers.origin !== origin
        )
          return send(403, { error: 'FORBIDDEN' })
        const context = resolve(req)
        if (req.url === '/view/open') {
          if (!context || context.signal.aborted) throw new KkwariError('FORBIDDEN')
          await readBody(req, 1024, 'view.open', decode)
          return await connect(req, httpFrames(res), context)
        }
        if (!['/view/send', '/view/intent'].includes(req.url)) return send(404, { error: 'NOT_FOUND' })
        const id = req.headers['x-relay-view']
        const run = connections.get(id)
        if (!run?.owner || run.context !== context || context.signal.aborted)
          throw new KkwariError('FORBIDDEN')
        const modern = req.url === '/view/intent'
        if (run.transport !== (modern ? 'sse' : 'legacy')) throw new KkwariError('FORBIDDEN')
        const bytes = await readBytes(req, intentLimit)
        if (modern) {
          const valid = () =>
            connections.get(id) === run && resolve(req) === context && !context.signal.aborted
          if (!valid() || !run.stream) throw new KkwariError('FORBIDDEN')
          // A 202 only acknowledges receipt of the bytes. The ordered
          // downlink supplies success or failure, including validation errors.
          send(202, { accepted: true })
          return await run.stream.command(bytes, valid)
        }
        const { offer, input } = await resolveIntent(run.owner.controller, bytes, decode)
        if (connections.get(id) !== run || resolve(req) !== context || context.signal.aborted)
          throw new KkwariError('FORBIDDEN')
        const view = await run.owner.controller.send(offer, input)
        if (connections.get(id) !== run || resolve(req) !== context || context.signal.aborted)
          throw new KkwariError('FORBIDDEN')
        send(200, { revision: view.revision })
      } catch (e) {
        const code = e.diagnostic?.code ?? (e instanceof KkwariError ? e.code : 'INTERNAL_ERROR')
        const status =
          {
            FORBIDDEN: 403,
            NOT_ALLOWED: 403,
            STALE_VIEW: 409,
            BUSY: 429,
            TOO_LARGE: 413,
            INTERNAL_ERROR: 500,
          }[code] ?? 400
        send(status, { error: code, ...(e.diagnostic?.path ? { path: e.diagnostic.path } : {}) })
      }
    },
    async close() {
      closed = true
      await Promise.allSettled([...connections.keys()].map((id) => drop(id, 'CLOSED')))
    },
  }
}
