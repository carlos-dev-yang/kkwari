// Hold or drop an actual Go reply *after* processing. Never substitute a
// successful response, business row, price, grant, event or computed value.
import assert from 'node:assert/strict'
import { until } from './support.mjs'
export async function gate(page, routePattern, { drop = false, mayCancel = false, hold = false } = {}) {
  const resume = Promise.withResolvers(),
    done = Promise.withResolvers()
  let received,
    error,
    cancelled = false
  await page.route(
    routePattern,
    async (route) => {
      try {
        const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 })
        assert.equal(response.status(), 200, 'Go rejected ' + routePattern)
        received = true
        if (drop && hold) await resume.promise
        if (drop) await route.abort('connectionreset')
        else {
          await resume.promise
          await route.fulfill({ response })
        }
      } catch (e) {
        if (mayCancel && received && /already handled|abort|cancelled/i.test(e.message)) cancelled = true
        else error = e
      } finally {
        done.resolve()
      }
    },
    { times: 1 },
  )
  return {
    async captured() {
      await until(() => received || error, 'real Go response ' + routePattern, 2600)
      if (error) throw error
    },
    async release() {
      resume.resolve()
      if (received) await done.promise
      if (error) throw error
      return cancelled ? 'cancelled' : 'released'
    },
  }
}
export function watchTotals(p) {
  return p.evaluate(() => {
    const seen = new Set()
    function record(n) {
      if (n?.hasAttribute?.('data-total')) seen.add(n.getAttribute('data-total'))
      for (const t of n.querySelectorAll?.('[data-total]') ?? []) seen.add(t.getAttribute('data-total'))
    }
    record(document.querySelector('main'))
    const watcher = new MutationObserver((changes) => {
      for (const { target, addedNodes, oldValue, type } of changes) {
        if (type === 'attributes' && oldValue !== null) seen.add(oldValue)
        record(target)
        for (const node of addedNodes) record(node)
      }
    })
    watcher.observe(document.querySelector('main'), {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-total'],
      attributeOldValue: true,
    })
    globalThis.readTotals = () => {
      watcher.disconnect()
      return [...seen]
    }
  })
}
