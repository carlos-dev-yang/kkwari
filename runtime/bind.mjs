// Trusted host side. Only commands returned by the bound engine are described.
// No manifest, selection predicate, service response or pricebook reaches a renderer.
import { bindView } from './client.mjs'
import { KkwariError, assertWire } from './host.mjs'
import { channel, viewProtocol } from './controller.mjs'

export async function openController(transport, catalog, options) {
  const { module, grants, scope, profile, lang = 'ko', signal } = options
  const commands = new Map(
    catalog.commands
      .filter((c) => c.module === module)
      .map(({ action, description, inputSchema, access }) => [
        action,
        { action, description, inputSchema, access },
      ]),
  )
  const session = await bindView(transport, { module, grants, scope, profile, lang, wireId: catalog.wireId })
  const project = (raw) => {
    const { protocol, stamp, columns, rows, busy, code } = raw
    if (protocol !== viewProtocol) throw new KkwariError('INCOMPATIBLE')
    const actions = raw.actions.map((name) => {
      const cmd = commands.get(name)
      if (!cmd) throw new KkwariError('INCOMPATIBLE')
      // A fresh descriptor even when a command remains available.
      return { ...cmd }
    })
    return {
      protocol,
      revision: stamp.generation + '.' + stamp.revision,
      lang,
      columns,
      rows,
      busy,
      actions,
      ...(code ? { code } : {}),
    }
  }
  if (signal?.aborted) {
    await session.close()
    throw new KkwariError('FORBIDDEN')
  }
  let done, detach
  function close(code = 'CLOSED') {
    if (done) return done
    signal?.removeEventListener('abort', revoke)
    detach?.()
    done = session.close()
    end(code)
    return done
  }
  const revoke = () => {
    close('FORBIDDEN').catch(() => {})
  }
  let shown = session.read()
  // Serialize notifications with external I/O. Busy frames can be shown at
  // once. No final values or controls leave this host until Rust has checked
  // every revision that arrived while the request was in flight.
  let running = false
  const queue = []
  function emit(raw, completed = false) {
    if (raw === shown || done) return
    shown = raw
    try {
      const publish = completed ? commit : update
      publish(project(raw))
    } catch {
      close('INVALID_RESPONSE').catch(() => {})
    }
  }
  async function execute(work) {
    if (running) throw new KkwariError('BUSY')
    running = true
    let completed = false
    try {
      await work?.()
      completed = !!work
    } finally {
      const acknowledgments = []
      while (queue.length) {
        const { change, resolve, reject } = queue.shift()
        try {
          await session.invalidate(change)
          acknowledgments.push(resolve)
        } catch (e) {
          acknowledgments.push(() => reject(e))
        }
      }
      running = false
      try {
        if (!done) emit(session.read(), completed)
      } finally {
        for (const settle of acknowledgments) settle()
      }
    }
    return controller.getSnapshot()
  }
  async function invalidate(change) {
    if (done) throw new KkwariError('CLOSED')
    assertWire(change)
    if (
      !change ||
      typeof change !== 'object' ||
      Object.keys(change).some((key) => !['source', 'revision'].includes(key))
    )
      throw new KkwariError('INVALID_INPUT')
    if (queue.length >= 128) throw new KkwariError('BUSY')
    return new Promise((resolve, reject) => {
      queue.push({ change: structuredClone(change), resolve, reject })
      if (!running) execute().catch(reject)
    })
  }
  const { controller, update, commit, observe, end } = channel(
    project(shown),
    async ({ action, input, form }) => {
      if (signal?.aborted || controller.getSnapshot().code === 'FORBIDDEN') throw new KkwariError('FORBIDDEN')
      try {
        return await execute(() => session[form ? 'dispatchForm' : 'dispatch'](action, input, shown))
      } catch (e) {
        if (signal?.aborted || controller.getSnapshot().code === 'FORBIDDEN')
          throw new KkwariError('FORBIDDEN')
        if (e.code === 'FORBIDDEN') revoke()
        throw e
      }
    },
  )
  detach = session.watch((raw) => {
    if (raw === shown) return
    if (raw.code === 'FORBIDDEN' || signal?.aborted) return revoke()
    if (raw.busy) emit(raw)
  })
  signal?.addEventListener('abort', revoke, { once: true })
  return { controller, observe, invalidate, close: () => close() }
}
