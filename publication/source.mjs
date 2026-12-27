// The only publication module that can open an engine. One read owns one
// transient session. Neither the host frame nor a backend record is a document.
import { engines, manifest } from '../node/cores.mjs'
import { openController } from '../runtime/bind.mjs'
import { offerFor } from '../runtime/controller.mjs'
import { createHost, serviceEffects } from '../runtime/host.mjs'
import { fail, freeze, trustedUrl } from './core.mjs'
import { requirePlan } from './plan.mjs'

const profile = manifest.profiles.find((p) => p.profile.writes === false)?.profile

export function reader(plan, connection, target = 'native', wasmModule) {
  if (!profile || plan.wireId !== manifest.wireId) fail('STALE_ENGINE')
  requirePlan(plan)
  if (!['wasm', 'native'].includes(target)) fail('UNKNOWN_TARGET')
  if (
    connection?.scope !== 'public' ||
    typeof connection.key !== 'string' ||
    !/^[\x21-\x7e]{1,2048}$/.test(connection.key)
  )
    fail('PUBLIC_CONNECTION_REQUIRED')
  const url = trustedUrl(connection.url, '$.connection.url')
  const service = serviceEffects(url.href, { authorization: 'Bearer ' + connection.key }, 2500)
  const pool = engines({ wasmModule })
  let closed = false,
    reads = 0

  async function one(read, input, path) {
    if (closed) fail('CLOSED')
    let revision,
      issued = 0
    const host = createHost({
      core: pool.create(target),
      perform(effect, signal) {
        if (++issued !== 1 || effect.action !== read.action) fail('UNEXPECTED_EFFECT', path)
        reads++
        return service(effect, signal)
      },
      observe(event, frame) {
        if (event.type === 'settle' && read.phases.includes(frame.view.phase))
          revision = read.revision.reduce((obj, key) => obj?.[key], event.response.data)
      },
    })
    const { controller, close } = await openController(host, manifest, {
      module: read.module,
      grants: [],
      scope: 'public',
      profile,
    })
    try {
      const offer = offerFor(controller, { revision: controller.getSnapshot().revision, action: read.action })
      const view = await controller.send(offer, input)
      if (issued !== 1 || !Number.isSafeInteger(revision) || view.code)
        fail('SOURCE_UNAVAILABLE', path, view.code ?? 'successful versioned read')
      if (view.rows.length !== 1 || view.busy) fail('INVALID_PROJECTION', path)
      const [record] = view.rows
      return { record, revision }
    } catch (error) {
      // An unavailable publication service must not look like a reader login problem.
      if (error.code === 'FORBIDDEN') fail('SOURCE_UNAVAILABLE', path, 'successful versioned read')
      throw error
    } finally {
      await close()
    }
  }

  function select(read, record, path) {
    return Object.fromEntries(
      read.fields.map((key) => {
        if (!Object.hasOwn(record, key)) fail('INVALID_PROJECTION', path + '.' + key)
        return [key, record[key]]
      }),
    )
  }
  async function collect(ids = Object.keys(plan.reads)) {
    const cache = new Map(),
      versions = new Map(),
      data = Object.create(null)
    for (const id of new Set(ids)) {
      if (!Object.hasOwn(plan.reads, id)) fail('UNKNOWN_READ')
      const read = plan.reads[id],
        rows = []
      for (const [i, input] of read.inputs.entries()) {
        const path = '$.reads.' + id + '.inputs[' + i + ']'
        // Deduplicate the same authorized operation for this collection only.
        // Projection happens per declaration, before a value can leave the reader.
        const key = JSON.stringify([read.action, input])
        if (!cache.has(key)) cache.set(key, await one(read, input, path))
        const { record, revision } = cache.get(key)
        const domain = JSON.stringify([read.action, read.resource ? input[read.resource] : null])
        if (versions.has(domain) && versions.get(domain) !== revision) fail('MIXED_REVISIONS', path)
        versions.set(domain, revision)
        rows.push(select(read, record, path))
      }
      data[id] = rows
    }
    return freeze(data)
  }
  return {
    collect,
    get reads() {
      return reads
    },
    async latest(id, input) {
      if (!Object.hasOwn(plan.reads, id) || plan.reads[id].live !== true) fail('UNKNOWN_READ')
      const read = plan.reads[id]
      const { record } = await one(read, input, '$.input')
      return freeze([select(read, record, '$.input')])
    },
    close() {
      closed = true
      pool.close()
    },
  }
}
