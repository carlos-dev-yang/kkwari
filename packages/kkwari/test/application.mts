// Copied to a clean npm application with only the packed framework installed.
// None of these assertions require React, Vue, TypeScript or @types in that app.
import { check, build } from 'kkwari'
import { useKkwari as useReact } from 'kkwari/react'
import { useKkwari as useVue } from 'kkwari/vue'
import { startKkwari, KkwariError, type Inputs, type Options, type Receipt, type Snapshot } from './dist/kkwari/index.mjs'

const result = await check({ feature: 'meter', case: 'add' })
if (result.ok) result.modules.includes('meter')
else result.error.code.toLowerCase()
const built = await build({ brief: true })
if (built.ok) built.wasmSha256.toLowerCase()
// @ts-expect-error publishing a single task would omit the rest of the app
await build({ feature: 'meter' })
// @ts-expect-error a named case requires a feature
await check({ case: 'add' })
// @ts-expect-error external expectations and a single case cannot be combined
await check({ feature: 'meter', case: 'add', against: './tests' })
// @ts-expect-error internal application lifecycle is not a package entry
await import('kkwari/runtime/app.mjs')

const app = await startKkwari({ endpoint: '/api/effect', lang: 'en' })
const c = app.controller
const snapshot: Snapshot = useReact(c)
const available: number | undefined = useVue(c).value.stock?.rows[0]?.available
const counter = c.select((state) => state.meter?.rows[0]?.meterCount)
const count: number | undefined = useReact(counter)
const stockId: string | undefined = snapshot.stock?.rows[0]?.itemId
const mixed = { itemId: 'ink', amount: 2 }
const operation = snapshot.meter?.actions.find((o) => o.action === 'meter.add')
if (operation) {
  const receipt = await c.send(operation, { amount: 1 })
  const local: Receipt<'meter'> = receipt
  const total: number | undefined = local.rows[0]?.meterCount
  const history: Receipt = receipt
  c.isCurrent(history)
  c.isCurrent(receipt)
  await c.send(operation, new FormData())
  // @ts-expect-error another task's result
  receipt.rows[0]?.available
  // @ts-expect-error invented receipt field
  receipt.rows[0]?.meterCont
  // @ts-expect-error receipts are immutable too
  receipt.rows[0]!.meterCount = 4
  // @ts-expect-error copying the descriptor does not copy its identity
  await c.send({ ...operation }, { amount: 1 })
  // @ts-expect-error do not manufacture a different command on the same task
  await c.send({ ...operation, action: 'meter.clear' } as const)
  // @ts-expect-error changing task and access is not a new grant
  await c.send({ ...operation, action: 'stock.read', access: 'read' } as const, { itemId: 'ink' })
  // @ts-expect-error receipt is history, never a new set of actions
  receipt.actions
  // @ts-expect-error wrong primitive
  await c.send(operation, { amount: '1' })
  // @ts-expect-error arguments belonging to another action
  await c.send(operation, { itemId: 'ink' })
  // @ts-expect-error an extra field from another action is still an error
  await c.send(operation, { amount: 1, itemId: 'ink' })
  // @ts-expect-error the same constraint applies to a variable
  await c.send(operation, mixed)
  // @ts-expect-error Parameters must keep checking literals in forwarded tuples
  const invalid: Parameters<typeof c.send> = [operation, { amount: 3, itemId: 'ink' }]
  const args: Parameters<typeof c.send> = [operation, { amount: 3 }]
  const fromTuple: Receipt<'meter'> = await c.send(...args)
  c.isCurrent(fromTuple)
  // @ts-expect-error add's amount is required
  await c.send(operation)
}
const selected = c.select((s) => s.meter?.actions.find((a) => a.action === 'meter.add'))
const selectedAdd = useReact(selected)
if (selectedAdd) {
  const receipt = await c.send(selectedAdd, { amount: 2 })
  const count: number | undefined = receipt.rows[0]?.meterCount
  // @ts-expect-error the same check applies after selection
  await c.send({ ...selectedAdd }, { amount: 2 })
}
const nested = c.select((s) => ({ read: s.stock?.actions[0] }))
const selectedRead = useVue(nested).value?.read
declare const input: Inputs['stock.read'] | FormData
declare const variants: { itemId: 'ink' } | { itemId: 'paper' }
declare const contaminated: Inputs['stock.read'] | typeof mixed | FormData
if (selectedRead) {
  const receipt = await c.send(selectedRead, { itemId: 'ink' })
  const available: number | undefined = receipt.rows[0]?.available
  // @ts-expect-error a selected offer remains tied to its task
  await c.send({ ...selectedRead }, { itemId: 'ink' })
  const either: Receipt<'stock'> = await c.send(selectedRead, input)
  c.isCurrent(either)
  await c.send(selectedRead, variants)
  // @ts-expect-error amount belongs to meter, even when passing a variable
  await c.send(selectedRead, mixed)
  const submission = [selectedRead, mixed] as const
  // @ts-expect-error spreading a tuple also preserves the extra key
  await c.send(...submission)
  // @ts-expect-error no branch of an input union can include amount
  await c.send(selectedRead, contaminated)
  const extra = { itemId: 'ink', traceId: 'client' }
  // @ts-expect-error arbitrary input keys are not part of the contract
  await c.send(selectedRead, extra)
}

function submitRead<T extends Inputs['stock.read'] | FormData>(value: T): Promise<Receipt<'stock'>> | undefined {
  if (selectedRead) return c.send(selectedRead, value)
}
function forward<T extends Parameters<typeof c.send>>(...submission: T) {
  return c.send(...submission)
}
declare const useLocal: boolean
if (operation && selectedRead) {
  const pair: Parameters<typeof c.send> = useLocal
    ? [operation, { amount: 2 }]
    : [selectedRead, { itemId: 'ink' }]
  const receipt: Receipt = await forward(...pair)
  c.isCurrent(receipt)
}

declare const endpoint: string
declare const lang: 'ko' | 'en'
const options: Options = { endpoint, lang }
await startKkwari(options)
await startKkwari({ endpoint, lang })
await startKkwari({ endpoint: '/api/stock-2', lang: 'ko' })
const elevated = { endpoint: '/api/effect', grants: ['admin'] }
// @ts-expect-error variables cannot supply grants either
await startKkwari(elevated)
const token = { ...options, token: 'untrusted' }
// @ts-expect-error excess keys in a spread
await startKkwari(token)
// @ts-expect-error absolute URL
await startKkwari({ endpoint: 'https://example.org/api' })
// @ts-expect-error protocol-relative path
await startKkwari({ endpoint: '//example.org' })
// @ts-expect-error backslash authority
await startKkwari({ endpoint: '/\\example.org' })
// @ts-expect-error relative path
await startKkwari({ endpoint: 'api' })
// @ts-expect-error query
await startKkwari({ endpoint: '/api?token=fake' })
// @ts-expect-error fragment
await startKkwari({ endpoint: '/api#fragment' })
// @ts-expect-error whitespace
await startKkwari({ endpoint: '/api path' })
// @ts-expect-error ASCII control
await startKkwari({ endpoint: '/api\x01path' })
// @ts-expect-error an invalid path in a literal union cannot be ignored
await startKkwari({ endpoint: lang === 'en' ? '/api' : '//outside' })
// @ts-expect-error an endpoint is required while the read workflow is present
await startKkwari()
// @ts-expect-error the caller cannot grant roles
await startKkwari({ endpoint: '/api/effect', grants: ['admin'] })
// @ts-expect-error the app defines its own tasks
snapshot.cart
// @ts-expect-error a field was invented
snapshot.stock?.rows[0]?.discount
// @ts-expect-error immutable snapshot
snapshot.meter!.rows[0]!.meterCount++
// @ts-expect-error a plain object cannot substitute for an issued action
await c.send({ action: 'meter.add', access: 'local' }, { amount: 1 })
// @ts-expect-error projection is synchronous
c.select(async (state) => state.meter)
// @ts-expect-error do not allow a promise in one branch of a selection
c.select((s) => s.stock ? s.stock.actions : Promise.resolve(undefined))
// @ts-expect-error asynchronous watchers have to use watchLatest
c.watch(async (state) => state.meter)
try {
  for (const offer of snapshot.meter?.actions ?? []) {
    if (offer.action === 'meter.clear') {
      const cleared: Receipt<'meter'> = await c.send(offer)
      c.isCurrent(cleared)
      // @ts-expect-error clear accepts no amount
      await c.send(offer, { amount: 7 })
    }
  }
  for (const offer of snapshot.stock?.actions ?? []) {
    const stock = await c.send(offer, { itemId: 'ink' })
    const itemId: string | undefined = stock.rows[0]?.itemId
    // @ts-expect-error unrelated local field
    stock.rows[0]?.meterCount
    // @ts-expect-error exact item id type
    await c.send(offer, { itemId: 1 })
  }
} catch (error) {
  if (error instanceof KkwariError) {
    const path: string | undefined = error.path
    // @ts-expect-error not every failure has an input path
    const required: string = error.path
    console.log(error.code, path)
  }
}
await app.close()
