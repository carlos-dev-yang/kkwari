// Only module names from the compiled catalogue participate in routing.
// An untrusted command, scenario or reply never supplies an import path.
import { checked } from '../node/guard.mjs'
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { inputs } from '../node/locations.mjs'
import { records } from './records.mjs'
import { manifest } from '../node/cores.mjs'
import { failure, owner } from './common.mjs'

const root = inputs()
const commands = new Map(manifest.commands.map((c) => [c.action, c]))
const services = new Map()
for (const [name, spec] of Object.entries(manifest.modules)) {
  if (!manifest.commands.some((c) => c.module === name && c.requestSchema)) continue
  if (!/^[a-z][a-z0-9]*$/.test(name)) throw new Error('Invalid module')
  const path = 'engine/features/' + name + '/fixture'
  const scripted = existsSync(root + path + '.mjs')
  const fixed = existsSync(root + path + '.json')
  if (scripted === fixed)
    throw Object.assign(new Error('INVALID_FIXTURE'), {
      diagnostic: {
        code: 'INVALID_FIXTURE',
        file: path,
        expected: 'one fixture.mjs or fixture.json',
        actual: fixed ? 'both' : 'missing',
      },
    })
  const impl = fixed ? records(name, path + '.json') : await import(pathToFileURL(root + path + '.mjs'))
  if (typeof impl.createService !== 'function') throw new Error('Invalid fixture for ' + name)
  services.set(name, { spec, impl })
}

export function fixtures(scope, initial = {}) {
  scope = checked('scope', scope)
  initial = checked('initial', initial)
  const principal = { ...owner, scope }
  const backends = new Map()
  for (const [name, { spec, impl }] of services) {
    const keys = new Set(['now', ...Object.keys(spec.initial.properties)])
    const options = Object.fromEntries(Object.entries(initial).filter(([key]) => keys.has(key)))
    const service = impl.createService(options)
    const methods = ['handle', 'stats', 'revoke']
    if (spec.clock) methods.push('advance')
    if (spec.compete.length) methods.push('compete')
    for (const method of methods) {
      if (typeof service?.[method] !== 'function')
        throw Object.assign(new Error('INVALID_FIXTURE'), {
          diagnostic: {
            code: 'INVALID_FIXTURE',
            file: 'engine/features/' + name + '/fixture.mjs',
            path: method,
            expected: 'service method',
            actual: 'missing',
          },
        })
    }
    backends.set(name, { service, spec })
  }
  return {
    handle(raw, settings = {}) {
      settings = checked('faults', settings)
      const request = checked('effect', raw)
      const { action } = request
      const command = commands.get(action)
      if (!command || !command.requestSchema) return failure('INVALID_INPUT')
      if (!command.scopes.includes(scope)) return failure('FORBIDDEN')
      const { service, spec } = backends.get(command.module)
      if (settings.offline === true) return failure('TRANSPORT')
      if (settings.malformed === true)
        return { kind: 'fact', api: command.replySchema.required.length ? 1 : 0, data: {} }
      if (settings.compete === true && spec.compete.includes(action)) service.compete(principal, request)
      const response = service.handle(principal, request)
      // Lost acknowledgements happen after the write, never before the service decision.
      return settings.drop === true && command.access === 'write' ? failure('TRANSPORT') : response
    },
    advance(ms) {
      const { elapseMs } = checked('faults', { elapseMs: ms })
      for (const { service, spec } of backends.values()) if (spec.clock) service.advance(elapseMs)
    },
    revoke() {
      for (const { service } of backends.values()) service.revoke(principal.user)
    },
    stats() {
      const values = {}
      for (const { service, spec } of backends.values()) {
        const stats = service.stats()
        for (const key of Object.keys(spec.stats.properties)) values[key] = stats[key]
      }
      return checked('stats', values)
    },
  }
}
