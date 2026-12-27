// Composition root. A screen binds one pre-authorized task. The refresh loop
// uses only an advertised empty-input read. No implicit replays of user input.
import { setTimeout as delay } from 'node:timers/promises'
import { active, manifest } from '../../node/cores.mjs'
import { createHost, KkwariError } from '../../runtime/host.mjs'
import { openController } from '../../runtime/bind.mjs'
import { synchronize } from '../../runtime/session.mjs'
import { rest } from './rest.mjs'

const bindings = Object.freeze({
  market: { grants: ['customer'], open: 'market.read', refresh: 'market.read' },
  social: { grants: ['member'], open: 'social.read', refresh: 'social.read' },
  pulse: {
    grants: ['observer'],
    open: 'pulse.read',
    input: { minutes: 1 },
    refresh: 'pulse.tick',
    interval: 1000,
    // These observe or freeze a stream. No command can mutate a resource.
    streamControls: ['pulse.pause', 'pulse.read', 'pulse.tick'],
  },
})

// One loopback connection per server, independent of open page count.
// Notifications are hints to read, never account rows or executable actions.
export async function startHub({ api, pool, trace, idle = 25000 }) {
  if (!Number.isSafeInteger(idle) || idle <= 0 || idle > 2147483647) throw new KkwariError('INVALID_INPUT')
  const life = new AbortController()
  const decoder = pool.create('native')
  const listeners = new Set()
  const keys = [
    'social',
    'pulse',
    ...Object.keys(api.keys)
      .filter((k) => k !== 'events')
      .map((k) => 'market.' + k),
  ]
  let versions = Object.fromEntries(keys.map((k) => [k, 0]))
  let connected = false,
    stream,
    watchdog,
    unavailable
  const ready = Promise.withResolvers()
  // Go emits a complete set of watermarks at least once per 10 seconds.
  // A healthy UI link alone cannot keep an orphaned task live. A short
  // reconnection gap is absorbed here. A longer blackout invalidates offers.
  function invalidate(code) {
    connected = false
    unavailable = code
    for (const item of [...listeners]) item.stop(code)
    listeners.clear()
    stream?.abort()
  }
  function arm() {
    clearTimeout(watchdog)
    if (life.signal.aborted) return
    watchdog = setTimeout(() => {
      invalidate('DISCONNECTED')
      trace?.({ type: 'idle' })
      arm()
    }, idle).unref()
  }
  function notify(force) {
    for (const item of listeners) item.follow(versions[item.key], force)
  }
  async function pump() {
    let wait = 100
    while (!life.signal.aborted) {
      try {
        stream = new AbortController()
        const signal = AbortSignal.any([life.signal, stream.signal])
        const res = await fetch(api.url + '/v1/events', {
          headers: { authorization: 'Bearer ' + api.keys.events },
          redirect: 'error',
          signal,
        })
        if (res.status === 403 || res.status === 401) {
          invalidate('FORBIDDEN')
          ready.reject(new KkwariError('FORBIDDEN'))
          life.abort()
          clearTimeout(watchdog)
          return
        }
        if (!res.ok || res.headers.get('content-type')?.split(';')[0] !== 'application/x-ndjson')
          throw Error('Event stream unavailable')
        let raw = ''
        for await (const part of res.body.pipeThrough(new TextDecoderStream('utf-8', { fatal: true }))) {
          raw += part
          if (raw.length > 16384) throw Error('Unbounded event')
          const lines = raw.split('\n')
          raw = lines.pop()
          for (const line of lines) {
            const notice = await decoder.decode('json', line)
            if (
              !notice ||
              Object.keys(notice).length !== keys.length ||
              keys.some((k) => !Number.isInteger(notice[k]) || notice[k] < 1 || notice[k] > 4294967295)
            )
              throw Error('Invalid event')
            if (signal.aborted) break
            if (keys.some((k) => notice[k] < versions[k])) throw Error('Regressed event')
            const changed = keys.some((k) => notice[k] !== versions[k])
            versions = notice
            unavailable = undefined
            arm()
            if (!connected || changed) {
              trace?.({ type: 'notice', ...versions })
              notify(!connected)
            }
            connected = true
            wait = 100
            ready.resolve()
          }
        }
      } catch (error) {
        if (!life.signal.aborted) trace?.({ type: 'disconnect', code: error.code ?? 'TRANSPORT' })
      } finally {
        connected = false
        stream?.abort()
      }
      await delay(wait, null, { signal: life.signal }).catch(() => {})
      wait = Math.min(wait * 2, 2000)
    }
  }
  arm()
  const pumping = pump()
  let closing
  function close() {
    if (closing) return closing
    life.abort()
    clearTimeout(watchdog)
    closing = pumping.then(() => decoder.close())
    invalidate('CLOSED')
    return closing
  }
  const timer = setTimeout(() => ready.reject(Error('Folio notification timeout')), 6000).unref()
  try {
    await ready.promise
  } catch (e) {
    await close()
    throw e
  } finally {
    clearTimeout(timer)
  }
  return {
    subscribe(module, actor, follow, stop) {
      if (unavailable) throw new KkwariError(unavailable === 'DISCONNECTED' ? 'UNAVAILABLE' : unavailable)
      if (life.signal.aborted) throw new KkwariError('CLOSED')
      const key = module === 'market' ? 'market.' + actor : module
      if (!Object.hasOwn(versions, key)) throw new KkwariError('FORBIDDEN')
      const item = { key, follow, stop }
      listeners.add(item)
      follow(versions[key], false)
      return () => listeners.delete(item)
    },
    close,
    disconnect: () => stream?.abort(),
    current: () => ({ ...versions }),
    connected: () => connected,
  }
}

export async function openTask({
  pool,
  api,
  module,
  actor,
  hub,
  target = 'native',
  signal,
  trace,
  intercept,
  clock = true,
}) {
  if (!Object.hasOwn(bindings, module)) throw new KkwariError('NOT_ALLOWED')
  const binding = bindings[module]
  const core = pool.create(target)
  const perform = rest({ api, actor, core, trace, intercept })
  const owner = await openController(
    createHost({
      core,
      perform,
      observe: trace
        ? (_, frame) =>
            trace({
              type: 'rust',
              actor,
              module,
              phase: frame.view.phase,
              action: frame.effect?.action,
              sequence: frame.view.rows[0]?.sequence,
              revision: frame.view.stamp.revision,
              code: frame.view.code,
            })
        : undefined,
    }),
    manifest,
    { module, grants: binding.grants, scope: 'review', profile: active, signal },
  )
  return synchronize(owner, binding, {
    clock,
    follow: (hint, stop) => hub?.subscribe(module, actor, hint, stop),
  })
}
