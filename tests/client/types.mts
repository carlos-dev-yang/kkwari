// This file must compile with the application's actual import map, even before a build.
// The examples deliberately include invalid lines which must remain compile errors.
import { launch, openTask, openGallery, openApp, connectTab, guidance } from '#kkwari-interface'
import { confirmed } from '../../adapters/recovery.mjs'
import type { Controller, View, Receipt, Reader, Owner } from '../../adapters/kkwari-stream.mjs'
import { useKkwari as useReact } from '../../adapters/react.mjs'
import { useKkwari as useVue } from '../../adapters/vue.mjs'
import { readers, taskReader } from '../../client/readers.mts'
import { startKkwari, readers as sdkReaders } from '../../client/sdk.mjs'
import { openRoom } from '../../client/room-tasks.mts'
import { showOrders } from './query-screen.mjs'

function renderer(c: Controller) {
  const view: View = useReact(c)
  const other: View = useVue(c).value
  const button = guidance(view).retry
  const off = c.watch((v) => console.log(v.busy))
  if (button)
    void c.send(button).then((result) => {
      void confirmed(result)
      // @ts-expect-error A submitted result cannot supply current actions.
      guidance(result)
      // @ts-expect-error A result is never a new set of actionable controls.
      void c.send(result.actions[0])
    })
  // @ts-expect-error The application owns its lifetime.
  c.close()
  // @ts-expect-error Only the gallery owner owns transport selection.
  void c.switchTransport('ws')
  return off
}

const identity = await launch('room', (e) => {
  if (e.type === 'terminal') console.log(e.code)
})
// @ts-expect-error The browser UI sees display identity only.
console.log(identity.permissions)
const app = await openApp({
  shop: (signal) => openTask({ base: '/shop', transport: 'ws', signal }),
  live: (signal) => openTask({ base: '/live', transport: 'sse', signal }),
})
// @ts-expect-error Order history is never part of the shared order row.
app.controller.getSnapshot().shop?.rows[0]?.entries
// @ts-expect-error A one-shot read cannot be dispatched as a shared mutation.
readers(app.controller).shop.view.getSnapshot()?.mutate.history
// A default slot has both a name and a task. Custom owners still compose.
// @ts-expect-error Swapping two valid task bases cannot retype a chart as a store.
await openApp({ shop: (signal) => openTask({ base: '/live', transport: 'ws', signal }) })
// @ts-expect-error A curator and a voter run the same module with different views.
await openApp({ host: () => openGallery({ base: '/vote', transport: 'ws' }) })
declare const custom: Owner
const arbitrary = await openApp({ a: () => custom, b: async () => custom })
const other: View | undefined = arbitrary.controller.getSnapshot().a
// @ts-expect-error A custom view does not establish a shop binding.
readers(arbitrary.controller).shop
const legacy = await openApp({ shop: () => custom })
const legacyView: View | undefined = legacy.controller.getSnapshot().shop
// @ts-expect-error Reusing a name in a generic app cannot confer browser fields.
readers(legacy.controller).shop
const mixed = await openApp({ shop: () => custom, live: () => openTask({ base: '/live', transport: 'ws' }) })
const mixedView: View | undefined = mixed.controller.getSnapshot().live
const combined = await openApp({ shop: () => openTask({ base: '/shop', transport: 'ws' }), extra: () => custom })
const customView: View | undefined = combined.controller.getSnapshot().extra
const shopTotal: number | undefined = combined.controller.getSnapshot().shop?.rows[0]?.totalKrw

const c = app.controller
const exact: Reader<number | undefined> = c.select((v) => v.shop?.rows[0]?.totalKrw)
const canAdd: Reader<boolean | undefined> = c.select((v) => v.shop?.rows[0]?.products[0]?.canAdd)
// @ts-expect-error An empty snapshot has no first row.
const certain: number = c.getSnapshot().shop!.rows[0].totalKrw
// @ts-expect-error Missing rows and a real zero are different.
const zero: number = exact.getSnapshot()
// @ts-expect-error Wrong spelling also fails in the existing select API.
c.select((v) => v.shop?.rows[0]?.ttoalKrw)
// @ts-expect-error The service reference never enters the storefront.
c.select((v) => v.shop?.rows[0]?.nextReference)
// @ts-expect-error The report has performance rows, not service unit prices.
c.select((v) => v.live?.rows[0]?.sales[0]?.unitKrw)
// @ts-expect-error A single-row view has no second row.
c.select((v) => v.shop?.rows[1])
const { shop, live } = readers(c)
// @ts-expect-error No feed in this app.
readers(c).feed
const amount: number | undefined = shop.totalKrw.getSnapshot()
const fee: number | undefined = useReact(shop.shippingKrw)
const row = useVue(shop.row).value
const genre: 'art' | 'photo' | 'riso' | undefined = row?.products[0]?.category
const placed: number | undefined = row?.orders[0]?.placedAt
const nested: boolean | undefined = shop.products.getSnapshot()?.[0]?.canAdd
// @ts-expect-error A listed group and its cells are immutable.
row!.products[0]!.quantity++
// @ts-expect-error A grouped column is a list, never a scalar record.
row?.orders.canCancel
// @ts-expect-error The list may be empty.
row?.products[0].sku
// @ts-expect-error List membership grants no other columns.
row?.products[0]?.canCancel
// @ts-expect-error Number does not widen to a string.
const wrong: string | undefined = shop.totalKrw.getSnapshot()
// @ts-expect-error Readers use the exact public name.
shop.ttoalKrw
// @ts-expect-error A server field cannot be selected by name.
shop.nextReference
// @ts-expect-error A field reader cannot submit actions.
shop.totalKrw.send
// @ts-expect-error Even the entire row has no dispatch authority.
shop.row.mutate
// @ts-expect-error Commands exist only on a displayed snapshot.
shop.mutate
const shown = shop.view.getSnapshot()
if (shown) {
  const subtotal: number | undefined = shown.row?.subtotalKrw
  const review = shown.mutate.review
  const access: 'local' | undefined = review?.access
  const refresh: 'read' | undefined = shown.mutate.read?.access
  const order: 'write' | undefined = shown.mutate.order?.access
  // @ts-expect-error Availability depends on the actual frame, even for a zero-input command.
  shown.mutate.order()
  // @ts-expect-error A review is a local transition with no input.
  review?.({ dueKrw: 1 })
  // @ts-expect-error No feed command is legal here.
  shown.mutate.publish
  // @ts-expect-error Refresh changes shared state. It is not a one-shot query.
  shown.query.read()
  const adjust = shown.mutate.adjust!
  // Allowed literal choices come from Rust. The available quantity remains dynamic.
  const direction = 'add'
  const request = adjust({ sku: 'blue', direction })
  const limit: number | undefined = shown.row?.freeShippingFromKrw
  const canDecrease: boolean | undefined = shown.row?.products[0]?.canDecrease
  // @ts-expect-error Only the three declared choices can reach the task.
  void adjust({ sku: 'blue', direction: 'plus' })
  // @ts-expect-error Unchecked string data needs narrowing.
  void adjust({ sku: 'blue', direction: String(direction) })
  const local: Promise<Receipt> | undefined = review?.()
  // @ts-expect-error Even local execution is asynchronous.
  const synchronous: Receipt = review!()
  // @ts-expect-error Missing direction.
  void adjust({ sku: 'blue' })
  // @ts-expect-error An integer cannot select a direction.
  void adjust({ sku: 'blue', direction: 1 })
  const withExtra = { sku: 'blue', direction: 'add', reference: 'fake' } as const
  // @ts-expect-error Host fields are not UI inputs, even via a variable.
  void adjust(withExtra)
  // @ts-expect-error Order number belongs to cancel, not order.
  void shown.mutate.order?.({ orderNumber: 'x' })
  const receipt = await request
  const oldAmount: number | undefined = receipt.rows[0]?.totalKrw
  const code: string | undefined = receipt.code
  const idle: false = receipt.busy
  const current: boolean = c.isCurrent(receipt)
  void confirmed(receipt)
  // @ts-expect-error A receipt cannot provide new executable controls.
  receipt.mutate
  // @ts-expect-error Nor can it expose wire descriptors.
  receipt.actions
  // @ts-expect-error A completion is typed to its task.
  receipt.rows[0]?.paused
}
const chart = live.view.getSnapshot()
void chart?.mutate.read?.({ minutes: 5 })
// @ts-expect-error The chart takes numeric minutes.
void chart?.mutate.read?.({ minutes: '5' })
// @ts-expect-error A chart read requires its input.
void chart?.mutate.read?.()
// @ts-expect-error Stream maintenance is not a button on this interface.
chart?.mutate.tick
const prices = app.controller.select((v) => v.shop?.rows)
for await (const values of prices.changes()) {
  console.log(values?.[0]?.totalKrw)
  break
}
// @ts-expect-error A read projection gives no dispatch authority.
void prices.send('market.order')
// @ts-expect-error This room has no feed instance.
app.controller.getSnapshot().feed
const opts = { base: '/shop', transport: 'ws' } as const
const task = await openTask(opts)
renderer(task.controller)()
const solo: number | undefined = taskReader(task.controller, 'shop').totalKrw.getSnapshot()
// @ts-expect-error A standalone controller and a slot must also match.
taskReader(task.controller, 'live')
const feed = await openTask({ base: '/feed', transport: 'ws' })
const feedPage = taskReader(feed.controller, 'feed').view.getSnapshot()
const deletable: boolean | undefined = feedPage?.row?.posts[0]?.canDelete
void feedPage?.mutate.sort?.({ popular: false })
// @ts-expect-error The incoming ownership bit is not in the projected post.
feedPage?.row?.posts[0]?.mine
// @ts-expect-error Sorting uses a boolean.
void feedPage?.mutate.sort?.({ popular: 'false' })
// @ts-expect-error The shop is bound for its lifetime.
await task.switchTransport('sse')
// @ts-expect-error The owner cannot set a user.
await openTask({ ...opts, actor: 'curator' })
// @ts-expect-error Nor select a server engine.
await openTask({ ...opts, engine: 'native' })
// @ts-expect-error The app is limited to named workflow slots.
await openTask({ ...opts, base: 'https://example.org/shop' })
// @ts-expect-error A shop workflow is not a gallery.
await openGallery(opts)
const votes = await openGallery({ base: '/shared', transport: 'ws' })
const ballot = taskReader(votes.controller, 'shared')
const choice: string | undefined = ballot.choice.getSnapshot()
// @ts-expect-error A valid read grant alone is enough to start. Choice can be absent.
const selected: string = ballot.row.getSnapshot()!.choice
void ballot.view.getSnapshot()?.mutate.cast?.({ sku: 'blue' })
// @ts-expect-error A voter cannot start the timer.
ballot.view.getSnapshot()?.mutate.timer
const wall = await openGallery({ base: '/wall', transport: 'sse' })
const audience = taskReader(wall.controller, 'wall')
const percent: number | undefined = audience.row.getSnapshot()?.works[0]?.percent
// @ts-expect-error No voter-only field on the public display.
wall.controller.getSnapshot().rows[0]?.choice
// @ts-expect-error No voter-only reader either.
audience.choice
// @ts-expect-error Wall displays cannot cast a vote.
audience.view.getSnapshot()?.mutate.cast
const host = await openGallery({ base: '/host', transport: 'ws' })
const curator = taskReader(host.controller, 'host').view.getSnapshot()
void curator?.mutate.timer?.({ seconds: 5 })
// @ts-expect-error A curator is not a voter.
curator?.row?.choice
// @ts-expect-error Nor can a curator call the voter's status command.
curator?.mutate.status
await votes.switchTransport('sse')
// @ts-expect-error No arbitrary protocol names.
await votes.switchTransport('poll')

// Compile each path independently of the generated declarations. The
// isolated history page is neither a cart, a server packet nor a receipt.
type Stage = 'ordered' | 'printing' | 'shipped' | 'cancelled'
type Page = {
  readonly entries: readonly {
    readonly orderNumber: string
    readonly placedAt: number
    readonly stage: Stage
    readonly amountKrw: number
    readonly items: string
    readonly quantity: number
  }[]
  readonly remaining: number
  readonly nextCursor?: string
}
const signal = new AbortController().signal
const result: Promise<Page> = c.query.orderHistory({ cursor: 'first' }, { signal })
declare const input: { readonly cursor: string } | undefined
const defaultOrNext: Promise<Page> = c.query.orderHistory(input, { signal })
const page = await shop.query.orderHistory()
const required: Page = page
declare const anyStage: Page
const everyStage: typeof page = anyStage
const lastPage: typeof page = { entries: [], remaining: 0 }
const firstPage: typeof page = { ...lastPage, nextCursor: 'earlier' }
const next: string | undefined = page.nextCursor
if (next) await c.query.orderHistory({ cursor: next })
const stage: Stage | undefined = page.entries[0]?.stage
const cart = c.getSnapshot().shop?.rows[0]
if (cart) {
  const total: number = cart.totalKrw
  const count: number = cart.products.length
}
// @ts-expect-error A page does not expose the server's range ID.
page.rangeId
// @ts-expect-error The incoming cursor is hidden even on a page with nextCursor.
page.cursor
// @ts-expect-error No cart projection in the isolated result.
page.totalKrw
// @ts-expect-error A historical row does not offer cancellation.
page.entries[0]?.canCancel
// @ts-expect-error Entry lookup can fail on an empty page.
page.entries[0].items
// @ts-expect-error No guarantee that a next page exists.
const alwaysMore: string = page.nextCursor
// @ts-expect-error Missing mandatory count.
const noCount: typeof page = { entries: [] }
// @ts-expect-error Empty history is an array, not an absent key.
const noEntries: typeof page = { remaining: 0 }
// @ts-expect-error A result cannot invent an order status.
const invalidStage: typeof page.entries[number]['stage'] = 'delivered'
// @ts-expect-error The page, array and entry are all immutable.
page.remaining = 0
// @ts-expect-error Cannot mutate the entry list.
page.entries.pop()
if (page.entries[0]) {
  // @ts-expect-error Cannot mutate a nested entry.
  page.entries[0].stage = 'ordered'
}
// @ts-expect-error No shared action or receipt on a query result.
c.isCurrent(page)
// @ts-expect-error A request given explicitly must contain a cursor.
c.query.orderHistory({})
// @ts-expect-error The cursor is an id, not a page index.
c.query.orderHistory({ cursor: 2 })
// @ts-expect-error Do not serialize an absent continuation as a cursor.
c.query.orderHistory({ cursor: page.nextCursor })
const withAccount = { cursor: 'first', account: 'other' }
// @ts-expect-error An extra field is invalid even via a named object.
c.query.orderHistory(withAccount)
declare const maybePrivate: { cursor: string } | typeof withAccount
// @ts-expect-error Every branch of the input must be safe.
c.query.orderHistory(maybePrivate)
// @ts-expect-error Cancellation uses an AbortSignal.
c.query.orderHistory(undefined, { signal: new AbortController() })
// @ts-expect-error Query options cannot choose the caller.
c.query.orderHistory(undefined, { actor: 'other' })
const caller = { signal, actor: 'other' }
// @ts-expect-error Do not accept identity settings alongside a real signal.
c.query.orderHistory(undefined, caller)
// @ts-expect-error Refreshing the cart updates the shared frame.
shop.query.read()
// @ts-expect-error Status confirms a specific submission.
c.query.status()
// @ts-expect-error A write is not a one-shot read.
c.query.order()
// @ts-expect-error The runtime has one public spelling.
shop.query.history()
// @ts-expect-error Query functions are not frame-specific offers.
shop.view.getSnapshot()?.mutate.orderHistory
// @ts-expect-error The result never becomes a cart reader.
shop.remaining
// @ts-expect-error Only the shop reader can query its pages.
live.query
// @ts-expect-error A stream controller has no order-history capability by default.
legacy.controller.query
// @ts-expect-error An external owner mapped to shop cannot acquire a capability.
mixed.controller.query
// @ts-expect-error A feed-only owner cannot run shop queries.
feed.controller.query
// @ts-expect-error The gallery owner cannot read orders.
wall.controller.query
declare const plain: Controller<import('../../client/browser.mjs').AppView<'shop'>>
// @ts-expect-error A static snapshot shape alone cannot grant query access.
readers(plain).shop.query
declare const soloPlain: Controller<import('../../client/browser.mjs').TaskView<'shop'>>
// @ts-expect-error A standalone controller without query must not gain it either.
taskReader(soloPlain, 'shop').query
const fromTask: Promise<Page> = task.controller.query.orderHistory()
const fromSingleReader: Promise<Page> = taskReader(task.controller, 'shop').query.orderHistory()
declare const worker: Worker
const tab = connectTab(worker)
const fromTab: Promise<Page> = (await tab.open(opts)).controller.query.orderHistory()
// @ts-expect-error Opening a different worker port cannot confer access to orders.
void (await tab.open({ base: '/feed', transport: 'ws' })).controller.query
const fromMixed: Promise<Page> = combined.controller.query.orderHistory()
const externalChart = await openApp({ shop: () => task, live: () => custom })
const fromBoundShop: Promise<Page> = readers(externalChart.controller).shop.query.orderHistory()
// @ts-expect-error Binding an external owner to live cannot grant chart fields.
readers(externalChart.controller).live
const renamed = await openApp({ other: () => task })
// @ts-expect-error Only a shop opener under the actual shop slot forwards queries.
renamed.controller.query
declare const useShop: boolean
const uncertain = await openApp({ shop: () => useShop ? task : custom })
// @ts-expect-error Either opener can run. The custom owner has no query port.
uncertain.controller.query
const room = await openRoom(() => 'ws', {})
const fromRoom: Promise<Page> = room.controller.query.orderHistory(undefined, { signal })
const sdk = await startKkwari('shop')
const sdkRoom = await startKkwari('room')
const fromSdk: Promise<Page> = sdk.controller.query.orderHistory()
const fromSdkRoom: Promise<Page> = sdkReaders(sdkRoom.controller).shop.query.orderHistory()
void showOrders(sdk.controller.query, signal, console.log)
void showOrders(sdkReaders(sdkRoom.controller).shop.query, signal, console.log)
// @ts-expect-error A single SDK screen does not open the other room tasks.
sdkReaders(sdk.controller).live
// @ts-expect-error A room controller does not give a feed reader the shop's query.
sdkReaders(sdkRoom.controller).feed.query
// @ts-expect-error Other SDK screens cannot query personal order history.
void (await startKkwari('live')).controller.query
// @ts-expect-error A gallery controller cannot supply order-history methods.
void showOrders((await startKkwari('vote')).controller, signal, console.log)
declare const route: 'shop' | 'live'
// @ts-expect-error An undecided screen cannot promise shop queries.
void (await startKkwari(route)).controller.query
// @ts-expect-error A dynamic standalone base has no guaranteed query either.
void (await openTask({ base: `/${route}`, transport: 'ws' })).controller.query
await votes.close()
await app.close()
// An owner keeps its declared slots after closure. Their values can be absent.
const afterClose = readers(app.controller)
const lateTotal: Reader<number | undefined> = afterClose.shop.totalKrw
const lateQuery: Promise<Page> = afterClose.shop.query.orderHistory()
// @ts-expect-error Ending a session cannot introduce a new task.
afterClose.feed
// @ts-expect-error A retained slot does not promise a live row.
const lateValue: number = lateTotal.getSnapshot()
