// This file runs through tsc in an independent meter + stock installation.
import { build } from 'kkwari'
import { startKkwari, type Inputs, type Reader, type Receipt, type Rows } from './dist/kkwari/index.mjs'

const result = await build()
if (result.ok) {
  const endpoint: boolean = result.requiresEndpoint
  const hosted: readonly string[] | undefined = result.hosted
  // @ts-expect-error the build report is immutable
  result.hosted?.push('another')
}

const app = await startKkwari({ endpoint: '/read' })
const { meter, stock } = app.flows
const first = meter.getSnapshot()
const count: number | undefined = first?.row?.meterCount
const row: Rows['stock'] | undefined = stock.getServerSnapshot()?.row
const reader: Reader<typeof first> = meter
// @ts-expect-error module names come from the app
app.flows.supplier
// @ts-expect-error a closed owner has no frame
first.busy
// @ts-expect-error a live frame may have no row
first?.row.meterCount
// @ts-expect-error no authority follows from being on screen
first?.actions.add({ amount: 1 })
// @ts-expect-error only declared action keys
first?.actions.increment
// @ts-expect-error no host refresh route
first?.refresh?.()
// @ts-expect-error a local workflow has no recovery read
first?.recovery?.()
// @ts-expect-error read-only rows
first!.row!.meterCount = 7
// @ts-expect-error read-only action map
first!.actions.clear = first!.actions.clear
// @ts-expect-error no asynchronous observer
meter.watch(async (frame) => frame?.row)
meter.watchLatest(async (frame) => frame.rows, (rows) => {
  const n: number | undefined = rows?.[0]?.meterCount
})
const add = first?.actions.add
const extras = { amount: 1, role: 'admin' }
declare const mixed: Inputs['meter.add'] | FormData
declare const bad: typeof mixed | typeof extras
if (add) {
  const name: 'meter.add' = add.action
  const local: 'local' = add.access
  const receipt: Receipt<'meter'> = await add({ amount: 1 })
  const ok: boolean = await app.confirmed(receipt, new AbortController().signal)
  await add(mixed)
  await add(new FormData())
  const pair: Parameters<typeof add> = [{ amount: 1 }]
  await add(...pair)
  // @ts-expect-error an issued function cannot be retargeted
  add.action = 'meter.add'
  // @ts-expect-error a function is not an issued descriptor
  await app.controller.send(add, { amount: 1 })
  // @ts-expect-error input required
  await add()
  // @ts-expect-error wrong command's input
  await add({ itemId: 'ink' })
  // @ts-expect-error string is not a number
  await add({ amount: '1' })
  // @ts-expect-error extra fields are also rejected in variables
  await add(extras)
  // @ts-expect-error a union must be safe on every branch
  await add(bad)
  // @ts-expect-error the wrong row type
  const other: Receipt<'stock'> = await add({ amount: 1 })
  // @ts-expect-error a current frame cannot confirm a submission
  await app.confirmed(first)
}
await first?.actions.clear?.()
await first?.actions.clear?.({})
// @ts-expect-error empty input
await first?.actions.clear?.({ amount: 1 })
const read = stock.getSnapshot()?.actions.read
if (read) {
  const access: 'read' = read.access
  const receipt = await read({ itemId: 'ink' })
  const stockCount: number | undefined = receipt.rows[0]?.available
  app.controller.isCurrent(receipt)
  // @ts-expect-error a result never contains executable handles
  receipt.actions
  // @ts-expect-error the row is from stock
  receipt.rows[0]?.meterCount
  // @ts-expect-error required read argument
  await read()
}

const panel = meter.attach()
const attached: Reader<typeof first> = panel
const addOnScreen = panel.getSnapshot()?.actions.add
if (addOnScreen) {
  const ok: Receipt<'meter'> = await addOnScreen({ amount: 1 })
  // @ts-expect-error inputs remain typed on an attached view
  await addOnScreen({ amount: '1' })
}
panel.detach()
// @ts-expect-error detachment applies to a single screen, never the shared reader
meter.detach()
