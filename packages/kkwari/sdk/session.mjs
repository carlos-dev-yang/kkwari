// Loaded only by a Worker whose generated binding opts into an authenticated
// host. Neither the identity nor the service routes enter a controller frame.
import { KkwariError, readObservation } from './runtime/host.mjs'
import { joinSignals } from './runtime/operation.mjs'
import { synchronize } from './runtime/session.mjs'
import { effectPost, sessionName } from './options.mjs'
import { openStreams } from './streams.mjs'

const failure = (code) => ({ kind: 'failure', code })
const denied = (code) => code === 'FORBIDDEN' || code === 'EXPIRED'
const record = (value) => value && typeof value === 'object' && !Array.isArray(value)
const path = (value) => typeof value === 'string' && value.length <= 256 && /^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/.test(value)
const same = (left, right) => left.length === right.length && left.every((key) => right.includes(key))
const local = { mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store' }

function checkHost(host, tasks) {
  const routes = Object.values(host.modules)
  const uses = (mode) => routes.some((route) => route.follow === mode)
  if (
    host.version !== 1 || !path(host.session) || !path(host.effects) || !routes.length ||
    ((uses('ws') || host.socket !== undefined) && !path(host.socket)) ||
    ((uses('sse') || host.events !== undefined) && !path(host.events)) ||
    !Object.keys(host.modules).every((name) => tasks.some(({ module }) => module === name))
  ) throw new KkwariError('INCOMPATIBLE')
}

function checkIdentity(session, modules) {
  if (
    !record(session) || session.protocol !== 'kkwari.session/1' || Object.keys(session).length !== 4 ||
    !sessionName(session.id) || !sessionName(session.actor) || !record(session.permissions) ||
    !same(Object.keys(modules), Object.keys(session.permissions))
  ) throw new KkwariError('INVALID_RESPONSE')
  for (const [name, grants] of Object.entries(session.permissions)) {
    if (!Array.isArray(grants) || new Set(grants).size !== grants.length ||
        !grants.every((grant) => modules[name].grants.includes(grant)))
      throw new KkwariError('INVALID_RESPONSE')
  }
  return session
}

// Rust computes the request even for an empty command. The synchronizer owns
// its target revision, while local transitions still use the live engine.
function readings(core, send, signal, canPrepare) {
  let staged
  return {
    async prepare(action) {
      // Null leaves the write fence in place and schedules a new plan. Never
      // guess an input or run a denied plan in the live command queue.
      if (!canPrepare) return null
      const plan = core.planEffect(action)
      if (plan === null) return null
      if (plan?.action !== action || !record(plan.input)) throw new KkwariError('INVALID_RESPONSE')
      // Both inputs are serialized by the same Rust engine.
      const input = JSON.stringify(plan.input)
      const reply = await send(plan, signal)
      if (reply?.kind === 'failure' && ['TRANSPORT', 'TIMEOUT', 'UNAVAILABLE', 'RATE_LIMITED'].includes(reply.code))
        return null
      return async (consume) => {
        signal.throwIfAborted()
        staged = { action, input, reply }
        try {
          return await consume()
        } finally {
          staged = undefined
        }
      }
    },
    perform(effect, cancel) {
      if (!staged) return send(effect, cancel)
      const { action, input, reply } = staged
      staged = undefined
      if (effect.action !== action || effect.afterMs !== 0 || JSON.stringify(effect.input) !== input)
        return failure('INVALID_RESPONSE')
      return reply
    },
  }
}

// A ready channel can still be waiting for an observation. Track only what
// to display here. The synchronizer owns all retries, offers and receipts.
async function followTask(owner, route, io, subscribe, report) {
  let published, live, delayed = false, wanted = 0
  const sequence = (frame) => frame.rows[0]?.sequence ?? 0
  // The write fence can hide a read on the published controller. Only
  // its absence in the Rust workflow itself means that following paused.
  const follows = () => owner.controller.getSnapshot().actions.some(
    (a) => a.action === route.refresh && a.access === 'read',
  )
  function status() {
    if (!live) return report('reconnecting')
    const frame = published?.getSnapshot()
    if (frame?.revision) {
      const behind = sequence(frame) < wanted
      // A command error alone says nothing about the connection. Only
      // a settled frame can retire an existing delay.
      if (frame.busy || frame.code) delayed ||= behind
      else delayed = behind && follows()
    }
    report(delayed ? 'delayed' : 'online')
  }
  function follow(hint, end, online) {
    return subscribe((revision) => {
      wanted = Math.max(wanted, revision)
      hint(revision)
    }, end, (connected) => {
      if (live === connected) return
      live = connected
      online(connected)
      status()
    })
  }
  async function prepare(action) {
    const target = wanted
    const apply = await io.prepare(action)
    if (apply === null) {
      status()
      return null
    }
    return async (consume) => {
      const result = await apply(consume)
      if (result && (result.code || sequence(result) < target)) delayed = true
      return result
    }
  }
  const task = await synchronize(owner, route, { follow, prepare })
  // Only a frame accepted and published by the live workflow can recover
  // the link. An HTTP response may still be rejected or superseded.
  published = task.controller
  status()
  published.subscribe(() => {
    if (delayed) status()
  })
  return task
}

export async function openSession({ binding, tasks, bind, signal, stop, onConnection }) {
  const { host, recoveries } = binding
  checkHost(host, tasks)
  const decode = (bytes) => tasks[0].core.decode('json', bytes)
  function revoke(code) {
    stop(code)
    throw new KkwariError(code)
  }
  async function login() {
    if (signal.aborted) throw new KkwariError(signal.reason)
    const deadline = joinSignals(signal, AbortSignal.timeout(5000))
    try {
      const response = await fetch(host.session, { ...local, signal: deadline.signal })
      if (response.status === 401 || response.status === 403) revoke('FORBIDDEN')
      if (!response.ok) {
        response.body?.cancel().catch(() => {})
        throw new KkwariError('DISCONNECTED')
      }
      const bytes = await readObservation(response)
      signal.throwIfAborted()
      try {
        return checkIdentity(decode(bytes), host.modules)
      } catch {
        throw new KkwariError('INVALID_RESPONSE')
      }
    } catch (error) {
      if (signal.aborted) throw new KkwariError(signal.reason)
      if (error instanceof KkwariError) throw error
      throw new KkwariError(deadline.signal.aborted ? 'TIMEOUT' : 'DISCONNECTED')
    } finally {
      deadline.dispose()
    }
  }
  const identity = await login()
  async function authorize() {
    const next = await login().catch((error) => {
      if (error.code === 'INVALID_RESPONSE') revoke('FORBIDDEN')
      throw error
    })
    if (next.id !== identity.id || next.actor !== identity.actor ||
        Object.entries(identity.permissions).some(([name, grants]) => !same(grants, next.permissions[name])))
      revoke('FORBIDDEN')
  }

  // Both transports pass observations through the same authority boundary,
  // including replies for a speculative read which might never be applied.
  function checked(raw) {
    let reply = raw
    if (raw instanceof Uint8Array) {
      try { reply = decode(raw) } catch { return failure('INVALID_RESPONSE') }
    }
    if (reply?.kind === 'failure' && denied(reply.code)) revoke(reply.code)
    return reply
  }
  async function request(effect, cancel) {
    const deadline = joinSignals(signal, cancel, AbortSignal.timeout(5000))
    try {
      deadline.signal.throwIfAborted()
      const options = effectPost(effect, deadline.signal)
      options.headers['X-Kkwari-Session'] = identity.id
      const response = await fetch(host.effects, options)
      if (response.status === 401 || response.status === 403) revoke('FORBIDDEN')
      if (response.status >= 500 || response.status === 408) {
        response.body?.cancel().catch(() => {})
        return failure('TRANSPORT')
      }
      const reply = checked(await readObservation(response))
      // A recovery read can release a pending write. Only a completed
      // response or an explicit 409 closure can establish its outcome.
      if (recoveries?.includes(effect.action)) {
        if (response.ok && response.status !== 200) return failure('INVALID_RESPONSE')
        if (reply?.code === 'STALE_RESOURCE' && response.status !== 409) return failure('INVALID_RESPONSE')
      }
      return response.ok || reply?.kind === 'failure' ? reply : failure('INVALID_RESPONSE')
    } finally {
      deadline.dispose()
    }
  }

  // The socket gets an HTTP path only for a declared receipt lookup.
  const lookup = async (effect, cancel) =>
    recoveries?.includes(effect.action) ? request(effect, cancel) : failure('TRANSPORT')
  const streams = Object.values(host.modules).some((r) => r.follow)
    ? openStreams({ host, identity, signal, decode, authorize, stop, request: lookup, recoveries })
    : undefined
  const states = Object.create(null)
  let connection, queued = false
  function link(module, value) {
    if (signal.aborted || states[module] === value) return
    states[module] = value
    if (queued) return
    queued = true
    // One socket event can notify several modules synchronously. Never
    // publish a partial roster or report just half of a dropped channel.
    queueMicrotask(() => {
      queued = false
      if (signal.aborted || (connection && Object.keys(states).every((k) => states[k] === connection[k]))) return
      connection = { ...states }
      onConnection(connection)
    })
  }
  const activate = []
  for (const task of tasks) {
    signal.throwIfAborted()
    const { module, core } = task
    if (!Object.hasOwn(host.modules, module)) {
      const owner = await bind(task)
      activate.push(() => owner)
      continue
    }
    const route = host.modules[module]
    async function send(effect, cancel) {
      if (signal.aborted) throw new KkwariError(signal.reason)
      try {
        const result = route.via === 'ws'
          ? checked(await streams.perform(effect, cancel, module))
          : await request(effect, cancel)
        signal.throwIfAborted()
        return result
      } catch (error) {
        if (signal.aborted) throw new KkwariError(signal.reason)
        if (denied(error?.code)) revoke(error.code)
        return failure('TRANSPORT')
      }
    }
    const cmd = binding.commands.find((c) => c.module === module && c.action === route.refresh)
    const canPrepare = cmd?.access === 'read' && record(cmd.requestSchema?.properties)
    const io = route.follow ? readings(core, send, signal, canPrepare) : { perform: send }
    const owner = await bind(task, { scope: route.scope, grants: identity.permissions[module], perform: io.perform })
    const { actions } = owner.controller.getSnapshot()
    if (!actions.length || (route.open && !actions.some((a) => a.action === route.open && a.access === 'read')))
      throw new KkwariError('FORBIDDEN')
    if (!route.open) {
      activate.push(() => owner)
      continue
    }
    if (!route.follow) {
      activate.push(() => synchronize(owner, route))
      continue
    }
    const subscribe = (hint, end, online) => streams.follow(module, hint, (code) => {
      stop(code, module)
      end(code)
    }, online)
    activate.push(() => followTask(owner, route, io, subscribe, (value) => link(module, value)))
  }
  // Every grant must pass a live Rust binding before the first connection.
  // A ready replay bridges changes between the handshake and the opening read.
  signal.throwIfAborted()
  await streams?.start()
  signal.throwIfAborted()
  const owners = await Promise.all(activate.map((open) => open()))
  signal.throwIfAborted()
  return { owners, actor: identity.actor }
}
