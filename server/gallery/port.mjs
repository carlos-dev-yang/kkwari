// A fixed, actor-bound backend port for a browser-local workflow. It knows
// neither rendered controls nor vote calculations. Worker grants are not
// credentials. Go performs the final permission and concurrency checks.
import { randomUUID } from 'node:crypto'
import { gallerySource } from './source.mjs'
import { eventFrames } from '../stream.mjs'
import { readBody } from '../io.mjs'
import { KkwariError } from '../../runtime/host.mjs'

export function galleryPort({ api, actor, transport, decode, signal, trace, ttl = 900000, intercept }) {
  const clients = new Map()
  const readOnly = actor === 'wall'
  if (actor === 'curator' || !Object.hasOwn(api.galleryKeys, actor)) throw new KkwariError('FORBIDDEN')
  const close = (code = 'FORBIDDEN') => {
    for (const client of clients.values()) client.end(code)
  }
  signal.addEventListener('abort', () => close(), { once: true })
  function allowed(req, origin) {
    return (
      !signal.aborted &&
      req.headers.host === new URL(origin).host &&
      (req.headers['sec-fetch-site'] === undefined || req.headers['sec-fetch-site'] === 'same-origin') &&
      (req.headers.origin === origin ||
        (req.method === 'GET' &&
          req.headers.origin === undefined &&
          req.headers['sec-fetch-site'] === 'same-origin'))
    )
  }
  async function attach(req, frames, origin, route) {
    if (
      !allowed(req, origin) ||
      clients.size >= 48 ||
      req.headers['transfer-encoding'] ||
      req.headers['content-length']
    )
      return frames.end('FORBIDDEN')
    const life = new AbortController()
    const session = randomUUID()
    // No real operation ID leaves this host. Aliases have no meaning on
    // another connection and are discarded with this short-lived port.
    const aliases = new Map()
    function alias(key) {
      if (key === 'read' || key === 'none') return key
      for (const [id, original] of aliases) if (original === key) return id
      if (aliases.size >= 8) aliases.delete(aliases.keys().next().value)
      const id = randomUUID()
      aliases.set(id, key)
      return id
    }
    function project(p) {
      if (
        !p ||
        (readOnly &&
          (p.choice !== 'none' ||
            p.nextReference !== 'none' ||
            p.reference !== 'read' ||
            p.outcome !== 'read'))
      )
        throw new KkwariError('INVALID_RESPONSE')
      const { revision, round, turn, open, timed, remaining, choice, outcome } = p
      return {
        revision,
        round,
        turn,
        open,
        timed,
        remaining,
        choice,
        outcome,
        reference: alias(p.reference),
        nextReference: alias(p.nextReference),
        works: p.works.map(({ sku, title, votes }) => ({ sku, title, votes })),
      }
    }
    let release,
      heart,
      source,
      active = false,
      started = false
    const expiry = setTimeout(() => end('EXPIRED'), ttl).unref()
    function end(code = 'DISCONNECTED') {
      if (!clients.delete(session)) return
      clearTimeout(expiry)
      clearInterval(heart)
      aliases.clear()
      release?.()
      life.abort()
      if (started && frames.ready()) frames.write(JSON.stringify({ kind: 'end', code, session }), 'end')
      frames.end(started ? undefined : code)
    }
    function write(value, id) {
      if (life.signal.aborted) return
      if (!frames.ready()) return end()
      frames.write(JSON.stringify(value), id)
    }
    async function perform(request) {
      const { kind, reference, ...input } = request ?? {}
      const fail = (code) => ({ session, kind: 'error', reference, code })
      if (active) return fail('BUSY')
      if (readOnly || !['cast', 'status'].includes(kind) || !aliases.has(reference)) return fail('FORBIDDEN')
      if (signal.aborted || life.signal.aborted || !source) return fail('FORBIDDEN')
      active = true
      try {
        const original = aliases.get(reference)
        // Use the generated requestSchema, including required and forbidden
        // fields. No JavaScript inference of quantities or control versions.
        let effect
        try {
          effect = await decode(
            'effect',
            JSON.stringify({ action: 'gallery.' + kind, input: { ...input, reference: original } }),
          )
        } catch (e) {
          if (!e.diagnostic) throw e
          return { ...fail('INVALID_INPUT'), path: e.diagnostic.path }
        }
        if (life.signal.aborted || signal.aborted) return fail('FORBIDDEN')
        const result = await source.perform(effect, life.signal)
        if (life.signal.aborted || signal.aborted) return fail('FORBIDDEN')
        if (result.kind === 'failure') return fail(result.code)
        if (result.data?.reference !== original) return fail('INVALID_RESPONSE')
        return { session, kind: 'result', reference, data: { ...project(result.data), reference } }
      } finally {
        active = false
      }
    }
    clients.set(session, { end, perform, route })
    frames.onClose(() => end('CLOSED'))
    try {
      source = await gallerySource({ api, actor, transport, signal: life.signal, decode, trace, intercept })
      if (life.signal.aborted) return source.close()
      frames.start()
      started = true
      let decoding = false
      if (route === 'ws' && !readOnly)
        frames.onIntent((bytes) => {
          if (decoding) return end('INVALID_SEQUENCE')
          decoding = true
          if (bytes.length > 4096) return end('INVALID_INPUT')
          Promise.resolve()
            .then(() => decode('json', bytes))
            .then(perform)
            .then((value) => {
              decoding = false
              write(value)
            })
            .catch(() => end('INVALID_RESPONSE'))
        })
      release = source.follow(() => {
        source
          .perform({ action: 'gallery.read' }, life.signal)
          .then(({ data }) => {
            if (!life.signal.aborted) write({ session, kind: 'frame', data: project(data) }, data.revision)
          })
          .catch(() => end('INVALID_RESPONSE'))
      }, end)
      if (life.signal.aborted) return release?.()
      let beat = 0
      heart = setInterval(() => {
        if (!frames.ready()) return end()
        frames.write(':alive', 'heartbeat-' + ++beat)
      }, 8000).unref()
    } catch {
      end('UNAVAILABLE')
    }
  }
  async function submit(req, res, origin) {
    const token = req.headers['x-relay-source']
    const bound = clients.get(token)
    const deny = (status) => res.writeHead(status).end()
    if (readOnly || req.method !== 'POST' || !allowed(req, origin) || bound?.route !== 'sse') return deny(403)
    try {
      const request = await readBody(req, 4096, 'json', decode)
      if (clients.get(token) !== bound || signal.aborted) return deny(403)
      const response = await bound.perform(request)
      if (clients.get(token) !== bound || signal.aborted) return deny(403)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(response))
    } catch (e) {
      return deny(e.code === 'TOO_LARGE' ? 413 : 400)
    }
  }
  return {
    protocol: 'relay.gallery.1',
    subscribe: (req, frames, origin) => attach(req, frames, origin, 'ws'),
    events: (req, res, origin) => attach(req, eventFrames(res), origin, 'sse'),
    submit,
    close,
    count: () => clients.size,
  }
}
