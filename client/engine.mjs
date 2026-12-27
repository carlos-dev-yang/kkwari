// Composition belongs to the application, never to a component. One caller
// owns a Worker with a set of independently serialized task instances.
import { openController } from '../runtime/bind.mjs'
import { createHost, KkwariError } from '../runtime/host.mjs'
import { synchronize } from '../runtime/session.mjs'
import { prepareReads } from './observation.mjs'
import { folioHttp } from '../adapters/folio-http.mjs'
import { duplex } from './duplex.mjs'
import { changes, chart } from './events.mjs'
import { roomSlots, taskModules } from './contracts.mts'

export const tasks = Object.freeze(taskModules)
export function slotsFor(screen) {
  if (screen === 'room') return Object.freeze(roomSlots)
  if (typeof screen !== 'string' || !Object.hasOwn(tasks, screen)) throw new KkwariError('INVALID_INPUT')
  return [screen]
}

function sessionOf(id, binding) {
  const route = binding?.session
  const read = (name) => binding.commands?.some(
    (cmd) => cmd.module === id && cmd.action === name && cmd.access === 'read',
  )
  if (binding?.id !== id || !route || !read(route.open) || !read(route.refresh))
    throw new KkwariError('INVALID_INPUT')
  return route
}

// An extra package used for size measurements is never an identity grant.
export function registryFor(bundles) {
  return Object.fromEntries([...new Set(Object.values(tasks))].map((id) => {
    sessionOf(id, bundles[id]?.binding)
    return [id, bundles[id]]
  }))
}

export function application({ origin, identity, authorize, notify, io }) {
  const groups = new Map()
  const actor = identity.actor
  const states =
    (topic, initial) =>
    (status, transport = initial) =>
      notify({ type: 'network', topic, transport, status })
  const tracks = (transport) => {
    if (!groups.has(transport))
      groups.set(
        transport,
        changes({ transport, authorize, connect: io.connect, onState: states('changes', transport) }),
      )
    return groups.get(transport)
  }
  return async function open({ binding, core, key, transport, signal, stop }) {
    if (typeof key !== 'string' || !Object.hasOwn(tasks, key) || !['ws', 'sse'].includes(transport))
      throw new KkwariError('INVALID_INPUT')
    const module = tasks[key]
    const route = sessionOf(module, binding)
    // Keep the whole identity for revocation checks. Rust only receives
    // grants held by the account AND permitted for this specific page.
    const held = identity.permissions[module]
    if (!held?.includes(binding.readGrant)) throw new KkwariError('FORBIDDEN')
    const grants = held.filter((grant) =>
      grant === binding.readGrant || binding.extraGrants?.[key]?.includes(grant))
    let owner, source
    try {
      // A grant must pass the Rust binding before opening even the first
      // socket. No transport is acquired during binding.
      const host = createHost({ core, perform: (effect, cancel) => source.perform(effect, cancel) })
      owner = await openController(host, binding, {
        module,
        grants,
        scope: 'review',
        profile: binding.profile,
        signal,
      })
      signal.throwIfAborted()
      if (module === 'gallery') {
        source = await duplex({
          recoveries: binding.recoveries,
          idle: () => !owner.controller.getSnapshot().busy,
          accepted: (version) => owner.controller.getSnapshot().rows[0]?.sequence === version,
          authorize,
          onState: states(module, transport),
          root: origin + '/v1/gallery/',
          actor,
          signal,
          transport,
          link: io.connect,
          request: io.request,
          decode: core.decode,
        })
      } else if (module === 'pulse') {
        source = chart({
          decode: core.decode,
          connect: io.connect,
          authorize,
          transport,
          onState: states(module, transport),
        })
      } else {
        source = {
          ...prepareReads({
            core,
            signal,
            perform: folioHttp({ url: origin, core, denied: stop, request: io.request }),
            notify: states(module, transport),
          }),
          follow: (hint, end, online) => tracks(transport)(module, core.decode, hint, end, online),
        }
      }
      signal.throwIfAborted()
      const job = await synchronize(owner, route, { follow: source.follow, prepare: source.prepare })
      return source.switchTransport ? { ...job, switchTransport: source.switchTransport } : job
    } catch (e) {
      await owner?.close()
      source?.close?.()
      core.close()
      throw e
    }
  }
}
