// Keep real WS and SSE traffic flowing while losing only read replies for two
// of the four modules. A green connection must not conceal a failed refresh.
import assert from 'node:assert/strict'
import { controlledLink } from './link.mjs'
import { openProbe, until } from './probe.mjs'

export async function stalled({ browser, ...service }) {
  const link = await controlledLink(service.url)
  const context = await browser.newContext()
  const errors = []
  let other
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(9000)
    page.on('pageerror', (e) => errors.push(e.message))
    const by = (id) => page.getByTestId(id)
    const total = (price) => by('cart-total').filter({ hasText: price }).waitFor()
    const signals = async (keys, value) =>
      Promise.all(
        keys.map((id) =>
          by(id)
            .and(page.locator('[data-connection=' + value + ']'))
            .waitFor(),
        ),
      )
    const affected = ['market', 'pulse']
    const unaffected = ['gallery', 'social']
    const all = [...affected, ...unaffected]
    async function delayed() {
      await signals(affected, 'delayed')
      await signals(unaffected, 'online')
      for (const name of affected) {
        const text = await by(name + '-connection').innerText()
        assert.match(text, /지연|마지막|최신|갱신/)
      }
      assert.equal(
        await page
          .locator('.indicator')
          .evaluate(
            (el) =>
              getComputedStyle(el, '::before').display === 'none' ||
              getComputedStyle(el, '::before').content === 'none',
          ),
        true,
      )
      await total('31,000원')
      assert.equal(await by('order').and(page.locator(':enabled')).count(), 0)
    }

    await page.goto(link.url)
    await by('login-name').selectOption('mina')
    await by('login-code').fill(service.codes.mina)
    await by('login-submit').click()
    await signals(all, 'online')
    await by('add-blue').click()
    await total('31,000원')
    await by('review').click()
    await by('order').and(page.locator(':enabled')).waitFor()
    other = await openProbe(browser, service, 'mina')
    assert.equal((await other.view('market')).totalKrw, 31000)
    link.loseReads(true)
    const changed = await other.ok('market.adjust', { sku: 'blue', direction: 'add' })
    assert.equal(changed.totalKrw, 56000)
    await until(
      () => link.dropped('market.read') && link.dropped('pulse.tick'),
      'lost checkout + chart reads',
    )
    await delayed()
    // Holding the channels down is independent of the read failures.
    link.block(true)
    link.cut()
    await signals(all, 'reconnecting')
    link.block(false)
    await until(() => link.ready(), 'actual channel recovery')
    await delayed()
    await by('nav-social').click()
    await by('market').waitFor({ state: 'detached' })
    await by('pulse').waitFor({ state: 'detached' })
    await by('nav-home').click()
    await delayed()
    const before = Number(await by('pulse').getAttribute('data-sequence'))
    link.loseReads(false)
    await total('56,000원')
    await signals(all, 'online')
    await until(
      async () => Number(await by('pulse').getAttribute('data-sequence')) > before,
      'fresh chart sample',
    )
    for (const name of affected) assert.equal(await by(name + '-connection').textContent(), '')
    await by('review').and(page.locator(':enabled')).waitFor()
    assert.equal(service.ledger().Orders.length, 0)
    assert(!link.log.some((entry) => entry.action === 'market.order'))
    assert.equal(page.workers().length, 1)
    assert.deepEqual(errors, [])
    return {
      affected,
      unaffected,
      observed: [31000, 56000],
      orders: 0,
      transitions: ['online', 'delayed', 'reconnecting', 'delayed', 'online'],
      reattached: true,
      dropped: [link.dropped('market.read'), link.dropped('pulse.tick')],
    }
  } finally {
    await other?.close()
    await context.close()
    await link.close()
  }
}
