// Exercise the installed page through the real Go service. Control delivery
// of requests and replies without inventing receipts or clocks.
import assert from 'node:assert/strict'
import { controlledLink } from './link.mjs'
import { openProbe, pauseChart, until } from './probe.mjs'

// Use the actual installed mount and market renderer. Retain a callable
// directly from the frame, bypassing the DOM event and UI freshness guards.
export async function panelLifetime(service) {
  const client = await openProbe(service.browser, service, 'mina')
  const { page, link } = client
  const by = (id) => page.getByTestId(id)
  try {
    await pauseChart(client)
    const [worker] = page.workers()
    await page.evaluate(async () => {
      const { mount } = await import('/ui.mjs')
      const { market } = await import('/market.mjs')
      const root = document.createElement('section')
      window.openShop = () => {
        document.body.append(root)
        window.dispose = mount(root, owner, 'market', (body, options) => {
          const draw = market(body, options)
          return frame => {
            window.order = frame.actions.order
            draw(frame)
          }
        }, { page: 'market' })
      }
      openShop()
    })
    await by('add-blue').press('Enter')
    await by('cart-total').filter({ hasText: /^31,000원$/ }).waitFor()
    assert(await by('add-blue').evaluate(node => node === document.activeElement))
    const mark = link.log.length
    await by('review').click()
    await by('order').and(page.locator(':enabled')).waitFor()
    const retained = await page.evaluate(async () => {
      const before = owner.flows.market.getSnapshot().actions.order
      const oldOrder = window.order
      const stop = dispose
      stop()
      openShop()
      stop() // a second cleanup must leave the new occupant of the same root intact
      const mounted = !!document.querySelector('[data-testid=order]:enabled')
      const current = typeof before === 'function' && before === owner.flows.market.getSnapshot().actions.order
      const result = await oldOrder().then(() => 'accepted', error => error.code)
      return { current, mounted, result }
    })
    const staleOrders = service.ledger().Orders.length
    assert.deepEqual({ ...retained, stored: staleOrders },
      { current: true, mounted: true, result: 'STALE_VIEW', stored: 0 })
    const outbound = link.log.length - mark
    assert.equal(outbound, 0, 'local review, remount and stale order sent no HTTP or WS command')
    assert.equal(await by('cart-total').textContent(), '31,000원')

    // Once admitted, removing the panel must not cancel or repeat the order.
    const reply = link.hold('market.order')
    await by('order').click()
    assert.equal(await reply.reached(), 200)
    await page.evaluate(() => dispose())
    assert.equal(await by('cart-total').count(), 0)
    reply.pass()
    await until(async () => (await client.view('market')).orders.length === 1, 'order without a panel')
    await page.evaluate(() => openShop())
    assert.equal(await by('cart-total').textContent(), '0원')
    assert.equal(await by('orders-link').count(), 1)
    const orders = service.ledger().Orders
    assert.deepEqual(orders.map(o => [o.Account, o.Amount, o.Items]), [['mina', 31000, { blue: 1 }]])
    assert.equal(link.log.filter(entry => entry.action === 'market.order').length, 1)
    assert(page.workers().length === 1 && page.workers()[0] === worker)
    assert.deepEqual(client.errors, [])
    return {
      retained: retained.result, sameAppAction: retained.current, secondDisposeSafe: retained.mounted,
      outbound, staleOrders, orders: orders.length, orderKrw: orders[0].Amount,
    }
  } finally {
    await client.close()
  }
}

export async function drafts({ browser, url, codes, ledger }) {
  const link = await controlledLink(url)
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  context.setDefaultTimeout(9000)
  const errors = []
  try {
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    const by = (id) => page.getByTestId(id)
    const ready = (id) => by(id).and(page.locator(':enabled')).waitFor()
    const post = by('post-body')
    const work = by('post-sku')
    const trace = (...names) => link.log.filter((m) => names.includes(m.action))
    const checkDraft = async (body, sku) => {
      assert.equal(await post.inputValue(), body, 'submitted text and a newly edited draft are distinct')
      assert.equal(await work.inputValue(), sku, 'keep the attachment with its draft')
    }
    async function sendTwice(id, action) {
      await ready(id)
      const reply = link.hold(action)
      await by(id).evaluate((button) => {
        const form = button.form
        form.requestSubmit()
        form.requestSubmit()
      })
      assert.equal(await reply.reached(), 200)
      assert(await by(id).isDisabled())
      assert.equal(await by(id).innerText(), '확인 중')
      return reply
    }
    async function discardBoth(id, action) {
      const lookup = link.hold('social.status')
      const write = await sendTwice(id, action)
      write.truncate()
      assert.equal(await lookup.reached(), 200)
      lookup.truncate()
      await ready('social-status')
      assert(await by(id).isDisabled())
      const calls = trace(action, 'social.status').slice(-2)
      assert.deepEqual(calls.map((m) => m.action), [action, 'social.status'])
      assert(calls[0].reference && calls[0].reference === calls[1].reference)
      return calls[0].reference
    }

    await page.goto(link.url)
    await by('login-code').fill(codes.mina)
    await by('login-submit').click()
    await by('nav-social').click()
    await ready('publish')
    assert.equal(page.url(), link.url + '/')
    assert.equal(await page.title(), 'Print Club')

    const existing = new Set(ledger().Posts.map((p) => p.ID))
    const stored = () => ledger().Posts.filter((p) => !existing.has(p.ID))

    // Validation is a Rust decision. Nothing was transmitted or cleared.
    await work.selectOption('blue')
    const long = '글'.repeat(241)
    await post.fill(long)
    await by('publish').click()
    await by('social-message').filter({ hasText: /글자 수/ }).waitFor()
    await checkDraft(long, 'blue')
    await post.fill('   ')
    await by('publish').click()
    await by('social-message').filter({ hasText: /입력한 내용/ }).waitFor()
    await checkDraft('   ', 'blue')
    assert.equal(trace('social.publish').length, 0)

    // An attachment-only edit changes the draft, even with identical text.
    const first = '첫 전시의 작품'
    await post.fill(first)
    const slow = await sendTwice('publish', 'social.publish')
    await work.selectOption('coast')
    slow.pass()
    await ready('publish')
    await checkDraft(first, 'coast')
    assert.match(await by('publish-note').textContent(), /저장.*초안/)
    await by('nav-market').click()
    await by('nav-social').click()
    await checkDraft(first, 'coast')
    assert.match(await by('publish-note').textContent(), /저장.*초안/, 'the notice belongs to this draft')
    const [saved] = stored()
    assert.deepEqual([saved.Account, saved.Body, saved.SKU], ['mina', first, 'blue'])
    assert.equal(trace('social.publish').length, 1)
    const id = saved.ID
    const reply = by('comment-body-' + id)
    await by('replies-' + id).click()
    const comment = '같은 문장도 새 초안'
    await reply.fill(comment)
    const reference = await discardBoth('comment-' + id, 'social.comment')
    const held = link.hold('social.status')
    await by('social-status').click()
    assert.equal(await held.reached(), 200)
    await reply.fill('고쳐 쓰는 중')
    await reply.fill(comment)
    await by('nav-market').click()
    held.pass()
    await by('nav-social').click()
    await ready('comment-' + id)
    assert.equal(await reply.inputValue(), comment, 'editing and undoing must not discard this draft')
    await checkDraft(first, 'coast')
    assert.match(await by('comment-' + id + '-note').textContent(), /저장.*초안/)
    assert.deepEqual(stored()[0].Comments.map((item) => item.Body), [comment])
    assert.deepEqual(
      trace('social.comment', 'social.status').map((m) => m.reference),
      [reference, reference, reference],
    )

    // Remounting must forget old DOM and controls, while the same document
    // can keep its own text. A delayed success clears only the sent edit.
    await post.fill('두 번째 전시')
    assert.equal(await by('publish-note').textContent(), '')
    const previous = await post.evaluateHandle((field) => {
      const form = field.form
      const edit = form.oninput
      const submit = form.onsubmit
      return () => {
        edit()
        submit(new Event('submit', { cancelable: true }))
        return !form.isConnected && !form.oninput && !form.onsubmit && field.disabled && !field.value
      }
    })
    const next = await sendTwice('publish', 'social.publish')
    await post.fill('세 번째 전시')
    await by('nav-market').click()
    assert(await previous.evaluate((check) => check()))
    await by('nav-home').click()
    await checkDraft('세 번째 전시', 'coast')
    assert.equal(await reply.inputValue(), comment)
    assert.match(await by('comment-' + id + '-note').textContent(), /저장.*초안/)
    await post.focus()
    next.pass()
    await ready('publish')
    await checkDraft('세 번째 전시', 'coast')
    assert.match(await by('publish-note').textContent(), /저장.*초안/)
    assert(await post.evaluate(field => document.activeElement === field), 'a late reply must not steal focus')

    const third = await discardBoth('publish', 'social.publish')
    await by('nav-market').click()
    await by('nav-social').click()
    await checkDraft('세 번째 전시', 'coast')
    await by('social-status').click()
    await ready('publish')
    await checkDraft('', 'none')
    assert.equal(await reply.inputValue(), comment)
    assert.equal(await by('publish-note').textContent(), '')
    assert.deepEqual(trace('social.status').map((m) => m.reference), [reference, reference, third, third])
    assert.deepEqual(
      stored().map((p) => [p.Body, p.SKU]).sort(),
      [[first, 'blue'], ['두 번째 전시', 'coast'], ['세 번째 전시', 'coast']].sort(),
    )

    // Sign out while the writer waits. Even a real success cannot bring
    // the old text, actions or visible account back into this document.
    const sibling = await context.newPage()
    await sibling.goto(link.url)
    await sibling.getByTestId('logout').waitFor()
    await post.fill('회신 전 종료')
    const late = await sendTwice('publish', 'social.publish')
    await post.fill('화면에서 지워질 글')
    const old = await post.evaluateHandle((field) => ({ field, form: field.form }))
    const replyNote = by('comment-' + id + '-note')
    assert.match(await replyNote.textContent(), /저장.*초안/)
    const oldNotice = await replyNote.elementHandle()
    await sibling.getByTestId('logout').click()
    await by('session-ended').waitFor()
    late.pass()
    await sibling.getByTestId('login-submit').waitFor()
    assert(await old.evaluate(({ field, form }) =>
      !field.isConnected && field.disabled && !field.value && !form.oninput && !form.onsubmit))
    assert(await oldNotice.evaluate(node => !node.isConnected && !node.value))
    assert.equal(await post.count(), 0)
    assert.equal(await by('actor').count(), 0)
    assert.equal(page.workers().length, 0)

    // Even the same member starts a new document with no inherited notices.
    await by('retry').click()
    await by('login-code').fill(codes.mina)
    await by('login-submit').click()
    await by('nav-social').click()
    await ready('publish')
    await checkDraft('', 'none')
    assert.equal(await reply.inputValue(), '')
    assert.equal(await replyNote.textContent(), '')
    assert.equal(await by('publish-note').textContent(), '')
    assert.equal(trace('social.publish').length, 4)
    assert.equal(trace('social.comment').length, 1)
    assert.equal(stored().length, 4)
    assert.equal(stored().filter((p) => p.Body === '회신 전 종료').length, 1)
    assert.deepEqual(errors, [])
    return { posts: 4, comments: 1, lookups: 4, repeatedWrites: 0, revoked: true }
  } finally {
    await context.close()
    await link.close()
  }
}

// Both writes start over WS. The first lookup may also use HTTP while the
// socket reconnects. Lose that reply too and recover from a remounted panel.
export async function galleryRecovery({ browser, url, codes, ledger }) {
  const traces = []
  for (const [actor, button, write, read, retry, after] of [
    ['mina', 'cast-blue', 'gallery.cast', 'gallery.status', 'gallery-status', 'cast-coast'],
    ['curator', 'finish', 'gallery.finish', 'gallery.audit', 'gallery-audit', 'next'],
  ]) {
    const link = await controlledLink(url)
    const context = await browser.newContext()
    context.setDefaultTimeout(9000)
    let peer
    try {
      const page = await context.newPage()
      const by = (id) => page.getByTestId(id)
      const enabled = (id) => by(id).and(page.locator(':enabled')).waitFor()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto(link.url)
      await by('login-name').selectOption(actor)
      await by('login-code').fill(codes[actor])
      await by('login-submit').click()
      await by('nav-gallery').click()
      await enabled(button)
      let timer
      if (actor === 'curator') {
        await by('timer-seconds').fill('91')
        timer = await by('timer-seconds').elementHandle()
      }
      // A second tab of the same actor has the identical turn and reference.
      // Submit a different intent and let Go see it only after the winner.
      peer = await openProbe(browser, { url, codes }, actor)
      const competing = actor === 'mina' ? 'gallery.cast' : 'gallery.timer'
      const outgoing = peer.link.hold('out:' + competing)
      const rejection = peer.link.hold(competing)
      const rival = peer.submit(competing, actor === 'mina' ? { sku: 'coast' } : { seconds: 35 })
      rival.catch(() => {})
      assert.equal(await outgoing.reached(), 'ready')
      const submit = link.hold(write)
      const lookup = link.hold(read)
      await by(button).evaluate((node) => {
        node.click()
        node.click()
      })
      assert.equal(await submit.reached(), 'fact')
      outgoing.pass()
      submit.drop()
      assert.equal(await rejection.reached(), 'failure')
      rejection.drop()
      const response = await lookup.reached()
      if (response === 200) lookup.truncate()
      else {
        assert.equal(response, 'fact')
        lookup.drop()
      }
      await enabled(retry)
      await by('nav-market').click()
      if (timer) assert(await timer.evaluate((node) => !node.isConnected && node.disabled && !node.value))
      await by('nav-gallery').click()
      assert.equal(await by(button).and(page.locator(':enabled')).count(), 0)
      await by(retry).click()
      await enabled(after)
      const sent = link.log.filter((m) => m.action === write || m.action === read)
      const names = sent.map((m) => m.action)
      assert.deepEqual(names, [write, read, read])
      assert.equal(sent[0].via, 'ws')
      assert(sent[0].reference && sent.every((m) => m.reference === sent[0].reference))
      // The peer's lookup gets the winner's exact receipt. It must neither
      // report success nor keep polling for a turn already consumed.
      assert.equal((await rival).code, 'STALE_RESOURCE')
      const attempts = peer.link.log.filter((m) => m.action === competing || m.action === read)
      assert.deepEqual(attempts.map((m) => m.action), [competing, read])
      assert(attempts.every((m) => m.reference === sent[0].reference))
      // A receipt lookup can finish over HTTP while the peer's WebSocket
      // reconnects. A regular read needs the authenticated channel again.
      await until(
        () => peer.link.ready() && peer.page.evaluate(() =>
          owner.connection.getSnapshot()?.gallery === 'online' && !!window.offer('gallery', 'gallery.read'),
        ),
        'loser can refresh the ballot over the restored channel',
      )
      const latest = await peer.ok('gallery.read')
      if (actor === 'mina') assert.equal(latest.choice, 'blue')
      else assert.equal(latest.open, false)
      assert.deepEqual(peer.errors, [])
      assert.equal(ledger().Gallery.Votes.mina, 'blue')
      assert.equal(ledger().Gallery.Open, actor === 'mina')
      assert.deepEqual(errors, [])
      traces.push(names)
    } finally {
      await peer?.close()
      await context.close()
      await link.close()
    }
  }
  return traces
}
