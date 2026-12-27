// Let the real Worker time out while an HTTP write is still on its way to Go.
// The first status read can only say the operation has not arrived yet.
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { controlledLink } from './link.mjs'
import { until } from './probe.mjs'

export async function earlyLookup({ browser, url, codes, ledger }) {
  const link = await controlledLink(url)
  const context = await browser.newContext()
  const errors = []
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(9000)
    page.on('pageerror', (error) => errors.push(error.message))
    const by = (id) => page.getByTestId(id)
    const enabled = (id) => by(id).and(page.locator(':enabled'))
    const draft = by('post-body')
    const stored = (body) => ledger().Posts.filter((p) => p.Account === 'mina' && p.Body === body).length

    async function delayWrite(action, button) {
      const module = action.split('.')[0]
      const lookup = module + '.status'
      const check = module + '-status'
      const mark = link.log.length
      const outgoing = link.hold('out:' + action)
      const first = link.hold(lookup)
      await by(button).click()
      assert.equal(await outgoing.reached(), 'ready')
      return {
        async pending() {
          assert.equal(await first.reached(), 404)
          first.pass()
          const refresh = enabled(module + '-retry')
          await enabled(check).or(refresh).first().waitFor()
          assert.equal(await refresh.count(), 0, module + ' must retain the pending reference after 404')
          assert.equal(await enabled(check).count(), 1)
          assert.equal(await enabled(button).count(), 0)
        },
        async release(expected) {
          const late = link.hold(action)
          outgoing.pass()
          assert.equal(await late.reached(), expected)
          late.pass()
        },
        async resolve(expected) {
          const second = link.hold(lookup)
          await by(check).click()
          assert.equal(await second.reached(), expected)
          second.pass()
          const calls = link.log.slice(mark).filter((s) => s.action === action || s.action === lookup)
          assert.deepEqual(calls.map((s) => s.action), [action, lookup, lookup])
          assert(calls[0].reference && calls.every((s) => s.reference === calls[0].reference))
          return calls[0].reference
        },
      }
    }

    await page.goto(link.url)
    await by('login-code').fill(codes.mina)
    await by('login-submit').click()
    await by('add-blue').click()
    await by('review').click()
    await enabled('order').waitFor()
    assert.equal(await by('cart-total').innerText(), '31,000원')
    const body = '한 번만 저장할 게시글'
    await draft.fill(body)
    const order = await delayWrite('market.order', 'order')
    const post = await delayWrite('social.publish', 'publish')
    await Promise.all([order.pending(), post.pending()])
    assert.equal(ledger().Orders.length, 0)
    assert.equal(stored(body), 0)

    // Neither a new panel nor another submit event may replace the pending write.
    await by('nav-gallery').click()
    await by('nav-home').click()
    await enabled('market-status').waitFor()
    await enabled('social-status').waitFor()
    assert.equal(await enabled('review').count(), 0)
    assert.equal(await enabled('order').count(), 0)
    assert(await by('publish').isDisabled())
    assert.equal(await draft.inputValue(), body)
    await draft.evaluate((field) => field.form.requestSubmit())
    await Promise.all([order.release(200), post.release(200)])
    assert.equal(stored(body), 1)
    const orders = ledger().Orders
    assert.equal(orders.length, 1)
    const [sale] = orders
    assert.deepEqual([sale.Account, sale.Amount, sale.Items], ['mina', 31000, { blue: 1 }])
    await order.resolve(200)
    await by('orders-link').waitFor()
    assert((await by('market').innerText()).includes(sale.Number))
    await post.resolve(200)
    await enabled('publish').waitFor()
    await until(async () => (await draft.inputValue()) === '', 'confirmed draft cleared')

    // Keep a second write in transit through the server's five-second grace
    // period. Only a definitive server refusal lets the user submit it anew.
    const retry = '결과 확인 뒤 다시 보낼 글'
    await draft.fill(retry)
    const missing = await delayWrite('social.publish', 'publish')
    await missing.pending()
    await wait(5200)
    assert(await by('publish').isDisabled())
    const closed = await missing.resolve(409)
    await enabled('social-retry').waitFor()
    assert.equal(stored(retry), 0)
    await by('social-retry').click()
    await enabled('publish').waitFor()
    assert.equal(await draft.inputValue(), retry)
    await by('publish').click()
    await until(async () => (await draft.inputValue()) === '', 'resubmitted draft confirmed')
    assert.equal(stored(retry), 1)
    // Even after the user submits the same text under a fresh reference,
    // the original request must still be refused when it finally arrives.
    await missing.release(409)
    const writes = link.log.filter((s) => s.action === 'social.publish')
    assert.equal(writes.length, 3)
    assert(writes[2].reference && writes[2].reference !== closed)
    assert.equal(link.log.filter((s) => s.action === 'market.order').length, 1)
    assert.equal(ledger().Orders.length, 1)
    assert.equal(stored(body), 1)
    assert.equal(stored(retry), 1)
    assert.deepEqual(errors, [])
    return { orders: 1, posts: 2, closedWrites: 1, duplicateWrites: 0 }
  } finally {
    await context.close()
    await link.close()
  }
}
