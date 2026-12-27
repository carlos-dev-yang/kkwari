// Run on the separately installed browser build. The caller asserts that
// neither local transitions nor failed Rust validation caused an HTTP effect.
import assert from 'node:assert/strict'
import { block } from '../../../scripts/framework/guides.mjs'

export async function exerciseFlows(page) {
  const observed = await page.evaluate(async () => {
    const { meter, stock } = app.flows
    const first = meter.getSnapshot()
    const { add } = first.actions
    const read = stock.getSnapshot().actions.read
    const failures = []
    for (const [call, data] of [
      [add, { amount: '1' }],
      [read, { itemId: 'ink', role: 'admin' }],
    ]) {
      failures.push(await call(data).catch((e) => [e.code, e.path]))
    }
    const input = new FormData()
    input.append('amount', '7')
    const firstReceipt = await add(input)
    const attached = []
    const stop = meter.watch((view) => attached.push(view?.row?.meterCount))
    stop()
    const now = meter.getSnapshot()
    const raw = app.controller.getSnapshot().meter
    const stale = await add(input).catch((e) => e.code)
    const cleared = await now.actions.clear()
    return {
      failures,
      before: [Object.keys(first.actions), first.rows.length, first.row === undefined],
      shared: [raw.rows === now.rows, now.row === raw.rows[0], read === stock.getSnapshot().actions.read],
      attached, stale, rows: cleared.rows,
      completion: [await app.confirmed(firstReceipt), app.controller.isCurrent(firstReceipt),
        await app.confirmed(cleared), app.controller.isCurrent(cleared), await app.confirmed({ ...cleared })],
    }
  })
  assert.deepEqual(observed, {
    failures: [['INVALID_TYPE', '$.input.amount'], ['UNKNOWN_FIELD', '$.input.role']],
    before: [['add'], 0, true],
    shared: [true, true, true],
    attached: [7], stale: 'STALE_VIEW', rows: [{ meterCount: 0 }],
    completion: [true, false, true, true, false],
  })

  // A detached screen can no longer use the app's otherwise valid offer.
  for (const guide of ['flows.md', 'flows.ko.md']) {
    const source = block(new URL('../../../docs/framework/' + guide, import.meta.url), 'js', 'mountCounter')
    const result = await page.evaluate(async (source) => {
      const { mountCounter } = await import('data:text/javascript,' + encodeURIComponent(source))
      const output = document.createElement('output'), button = document.createElement('button')
      const detach = mountCounter(app, output, button)
      await button.onclick()
      const shown = output.textContent
      const retained = button.onclick
      const current = app.flows.meter.getSnapshot()
      detach()
      await retained()
      const unchanged = current === app.flows.meter.getSnapshot()
      await current.actions.clear()
      return [shown, output.textContent, button.onclick, button.disabled, unchanged]
    }, source)
    assert.deepEqual(result, ['1', '', null, true, true], guide)
  }
}
