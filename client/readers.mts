// Presentation only. Keep the controller's own Reader, Offer and Receipt
// identities, including its disposal, authority and submission semantics.
import type { Controller, Fields, Reader, Receipt, View } from '../adapters/kkwari-stream.mjs'
import type { Exact, QueryAccess, Row, Rows, Slot, TaskView } from './browser.mjs'
import { readerSlots } from './browser.mjs'
import { screens, type Shapes } from './contracts.mts'

type Screen<K extends Slot> = (typeof screens)[K]
type Completion<K extends Slot> = Omit<Receipt, 'rows'> & { readonly rows: Rows<K> }
type Submit<Input, Result> = <T extends Input>(input: Exact<T, Input>) => Promise<Result>
type Mutations<K extends Slot> = {
  readonly [A in keyof Screen<K>['access']]?: {
    readonly access: Screen<K>['access'][A]
  } & (A extends keyof Shapes[K]['inputs']
    ? Submit<Shapes[K]['inputs'][A], Completion<K>>
    : () => Promise<Completion<K>>)
}
export type Shown<K extends Slot> = TaskView<K> & { readonly mutate: Mutations<K> } &
  (Screen<K>['repeated'] extends true ? {} : { readonly row: Row<K> | undefined })
type Cells<K extends Slot> = { readonly row: Reader<Row<K> | undefined> } & {
  readonly [P in keyof Row<K>]-?: Reader<Row<K>[P] | undefined>
}
type TaskReaders<K extends Slot, C> = {
  readonly view: Reader<Shown<K> | undefined>
  readonly rows: Reader<Rows<K> | undefined>
} & (C extends QueryAccess<K> ? QueryAccess<K> : {}) &
  (Screen<K>['repeated'] extends true ? {} : Cells<K>)

function bind<T>(controller: Controller<T>, key: Slot, source: (frame: T) => View | undefined) {
  const screen = screens[key]
  const { module, access, repeated, fields } = screen
  const prefix = module + '.'
  // select caches by app frame. This cache is scoped to this controller
  // and keyed by the original task frame so other jobs do not wake us.
  const cache = new WeakMap<View, object>()
  function shown(frame: T) {
    const view = source(frame)
    if (!view) return
    if (!cache.has(view)) {
      const mutate: Record<string, unknown> = {}
      for (const offer of view.actions) {
        if (view.busy || !offer.action.startsWith(prefix)) continue
        const name = offer.action.slice(prefix.length)
        if (!Object.hasOwn(access, name) || Reflect.get(access, name) !== offer.access) continue
        // No latest-by-name lookup and no wrapping/cloning of the receipt.
        const run = (input?: Fields) => controller.send(offer, input)
        mutate[name] = Object.freeze(Object.assign(run, { access: offer.access }))
      }
      cache.set(view, { ...view, ...(repeated ? {} : { row: view.rows[0] }), mutate })
    }
    return cache.get(view)
  }
  const task: Record<string, unknown> = {
    view: controller.select(shown),
    rows: controller.select((v) => source(v)?.rows),
  }
  // The one-shot port belongs to the shop owner, not to a displayed frame.
  if ('queries' in screen && 'query' in controller) {
    const port = controller.query
    if (port && typeof port === 'object' && screen.queries.every((name) => typeof Reflect.get(port, name) === 'function'))
      task.query = port
  }
  if (!repeated) {
    const row = (v: T) => source(v)?.rows[0]
    task.row = controller.select(row)
    for (const field of fields) task[field] = controller.select((v) => row(v)?.[field])
  }
  return { task: Object.freeze(task), shown }
}

export function taskReader<K extends Slot, C = Controller<TaskView<K>>>(
  controller: Controller<TaskView<NoInfer<K>>> & C, slot: K,
): TaskReaders<K, C>
export function taskReader<K extends Slot>(controller: Controller<TaskView<K>>, slot: K) {
  return bind(controller, slot, (view) => view).task
}

type Bound<T> = {
  [K in keyof T & Slot]: NonNullable<T[K]> extends TaskView<K> ? K : never
}[keyof T & Slot]
type AppReaders<T, C> = { readonly [K in Bound<T>]: TaskReaders<K, C> } & {
  readonly view: Reader<{ readonly [K in Bound<T>]?: Shown<K> } | undefined>
}

type Snapshot = Readonly<Partial<Record<string, View>>>
const known = (key: string): key is Slot => Object.hasOwn(screens, key)
export function readers<T extends Snapshot, C = Controller<T>>(controller: Controller<T> & C): AppReaders<T, C>
export function readers<T extends Snapshot>(controller: Controller<T>) {
  const tasks: Record<string, unknown> = {}
  const selectors = new Map<string, (frame: T) => object | undefined>()
  for (const key of readerSlots(controller)) {
    if (!known(key)) continue
    const { task, shown } = bind(controller, key, (frame) => frame[key])
    tasks[key] = task
    selectors.set(key, shown)
  }
  // Multi-task screens need just one subscription to the controller vector.
  tasks.view = controller.select((frame) =>
    Object.fromEntries(Array.from(selectors, ([key, show]) => [key, show(frame)])),
  )
  return Object.freeze(tasks)
}
