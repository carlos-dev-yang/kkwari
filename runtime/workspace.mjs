// An app can run several isolated subscriptions. The usual case needs
// only a command name. Explicit handles also allow two jobs of one kind.
import { KkwariError } from './host.mjs'

export function workspace(manifest, create) {
  const modules = new Set(Object.keys(manifest.modules))
  const owners = new Map(manifest.commands.map((c) => [c.action, c.module]))
  const slots = new Map()
  const empty = Object.freeze({ phase: 'blank', actions: Object.freeze([]) })
  let closed = false
  let last
  function live() {
    if (closed) throw new KkwariError('CLOSED')
  }

  async function open(module, key = module) {
    live()
    if (!modules.has(module)) throw new KkwariError('UNKNOWN_MODULE')
    const current = slots.get(key)
    if (current) {
      if (current.module !== module) throw new KkwariError('WRONG_MODULE')
      return current.ready
    }
    const entry = { module }
    slots.set(key, entry)
    entry.ready = Promise.resolve()
      .then(() => create(module, key))
      .then(async (session) => {
        if (closed || slots.get(key) !== entry) {
          await session.close()
          throw new KkwariError('CLOSED')
        }
        // An unbound core advertises every entry command. A keyed handle
        // must advertise only what it can dispatch. Keep snapshot identity
        // for subscribers and map only this handle's own views back.
        const visible = new WeakMap()
        const source = new WeakMap()
        const project = (view) => {
          if (!visible.has(view)) {
            const actions = view.actions.filter((name) => owners.get(name) === module)
            const result =
              actions.length === view.actions.length
                ? view
                : Object.freeze({ ...view, actions: Object.freeze(actions) })
            visible.set(view, result)
            source.set(result, view)
          }
          return visible.get(view)
        }
        const invoke = (method) => async (action, input, shown) => {
          if (owners.get(action) !== module) throw new KkwariError('WRONG_MODULE')
          if (shown !== undefined && !source.has(shown)) throw new KkwariError('STALE_VIEW')
          return project(await session[method](action, input, source.get(shown)))
        }
        entry.handle = {
          read: () => project(session.read()),
          watch: (callback, select = (v) => v) => session.watch(callback, (v) => select(project(v))),
          dispatch: invoke('dispatch'),
          dispatchForm: invoke('dispatchForm'),
          async close() {
            if (slots.get(key) !== entry) return
            slots.delete(key)
            await session.close()
          },
        }
        return entry.handle
      })
      .catch((e) => {
        if (slots.get(key) === entry) slots.delete(key)
        throw e
      })
    return entry.ready
  }

  return {
    open,
    read(action) {
      live()
      const key = action === undefined ? last : owners.get(action)
      return slots.get(key)?.handle?.read() ?? empty
    },
    async dispatch(action, input, shown) {
      const module = owners.get(action)
      if (!module) throw new KkwariError('UNKNOWN_ACTION')
      const session = await open(module)
      last = module
      return session.dispatch(action, input, shown)
    },
    async close() {
      if (closed) return
      closed = true
      const all = [...slots.values()]
      await Promise.allSettled(all.map(async (entry) => (await entry.ready).close()))
      slots.clear()
    },
  }
}
