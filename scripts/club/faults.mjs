import assert from 'node:assert/strict'
import { openProbe, until } from './probe.mjs'

const add = (buyer, sku = 'blue') => buyer.ok('market.adjust', { sku, direction: 'add' })
const changed = (client, module, key, value) =>
  until(async () => (await client.view(module))?.[key] === value, module + '.' + key + ' = ' + value)

function singleWrite(link, write, lookup) {
  const trace = link.log.filter((m) => m.action === write || m.action === lookup)
  assert.deepEqual(
    trace.map((m) => m.action),
    [write, lookup],
  )
  assert(trace[0].reference && trace[0].reference === trace[1].reference)
  return trace.map(({ via, action }) => ({ via, action }))
}

export async function faults({ browser, ...service }) {
  const { ledger } = service
  const clients = []
  let step = 'open'
  const member = async (name) => {
    const c = await openProbe(browser, service, name)
    clients.push(c)
    return c
  }
  try {
    const a = await member('mina'),
      b = await member('jun')
    // Inspect a second set of grants before the first write. A correctly
    // hidden voting button cannot prove that the row itself was redacted.
    const observer = await openProbe(browser, service, 'curator')
    await observer.close()
    const { link } = a
    assert.equal(await a.page.evaluate(() => owner.actor), 'mina')
    const connection = (state) =>
      a.page.evaluate((state) => {
        const snapshot = owner.connection.getSnapshot()
        return ['pulse', 'market', 'social', 'gallery'].every((module) => snapshot?.[module] === state)
      }, state)
    await until(() => connection('online'), 'connected channels')
    const still = await a.ok('pulse.pause')
    assert.equal(still.paused, true)
    assert.equal((await add(a)).totalKrw, 31000)
    const other = await member('mina')
    assert.equal((await other.view('market')).totalKrw, 31000)
    step = 'blocked network'
    const mark = link.log.length
    link.block(true)
    for (let i = 0; i < 4; i++) {
      assert.equal((await a.ok('market.review')).reviewing, true)
      assert.equal((await a.ok('market.back')).reviewing, false)
      assert.equal((await a.ok('social.sort', { popular: i % 2 === 0 })).popular, i % 2 === 0)
    }
    assert.deepEqual(link.log.slice(mark), [])
    link.block(false)
    step = 'late observation and local transitions'
    // A second document changes the same cart twice. Hold the earlier
    // observation and ensure its bytes cannot become the final state.
    const first = link.hold('market.read')
    assert.equal((await add(other)).totalKrw, 56000)
    assert.equal(await first.reached(), 200)
    assert.equal((await a.ok('market.review')).totalKrw, 31000)
    assert.equal(await a.offered('market.order'), false)
    assert.equal((await a.ok('market.back')).reviewing, false)
    assert.equal((await add(other)).totalKrw, 84000)
    first.pass()
    await changed(a, 'market', 'totalKrw', 84000)
    const current = (await a.view('market')).sequence
    const mark2 = link.log.length
    link.repeat('market', current)
    link.repeat('market', current - 1)
    assert.equal((await a.ok('market.adjust', { sku: 'blue', direction: 'less' })).totalKrw, 56000)
    assert(
      !link.log.slice(mark2).some((m) => m.action === 'market.read'),
      'replayed hint caused an extra read',
    )
    step = 'lost order acknowledgement'
    await a.ok('market.review')
    const lost = link.hold('market.order')
    const sent = a.ok('market.order')
    sent.catch(() => {})
    assert.equal(await lost.reached(), 200)
    const db = ledger()
    assert.equal(db.Orders.length, 1)
    const order = db.Orders[0]
    assert.deepEqual(
      [order.Account, order.Amount, order.Stage, db.Available.blue],
      ['mina', 56000, 'ordered', 82],
    )
    // Deliver headers first. A reset before any response bytes can be
    // retried by the browser itself and is measured separately.
    lost.truncate()
    const reply = await sent
    assert.equal(reply.outcome, 'order')
    assert.equal(reply.subject, order.Number)
    const orderTrace = singleWrite(link, 'market.order', 'market.status')
    await changed(other, 'market', 'units', 0)
    await changed(b, 'pulse', 'revenueKrw', 56000)
    assert.equal(ledger().Orders.length, 1)
    step = 'vote acknowledgement lost after storage'
    const vote = link.hold('gallery.cast')
    const casting = a.submit('gallery.cast', { sku: 'blue' })
    casting.catch(() => {})
    assert.equal(await vote.reached(), 'fact')
    assert.equal(ledger().Gallery.Votes.mina, 'blue')
    vote.drop()
    const cast = await casting
    await changed(b, 'gallery', 'total', 1)
    await changed(a, 'gallery', 'choice', 'blue')
    const eligibility = async probe => Object.fromEntries(
      (await probe.view('gallery')).works.map(work => [work.sku, work.canCast]),
    )
    assert.deepEqual(await eligibility(a), { blue: false, coast: true, sun: true })
    assert.deepEqual(await eligibility(b), { blue: true, coast: true, sun: true })
    assert.equal(cast.code, undefined)
    const voteTrace = singleWrite(link, 'gallery.cast', 'gallery.status')
    assert.equal(voteTrace[0].via, 'ws')
    await until(async () => link.ready() && (await connection('online')), 'socket ready and authenticated')
    step = 'reconnect and catch up without a watcher'
    const reconnectMark = link.log.length
    link.block(true)
    link.cut()
    await until(() => !link.ready(), 'old channel closed')
    await until(() => connection('reconnecting'), 'visible disconnection')
    assert.equal((await b.ok('gallery.cast', { sku: 'coast' })).total, 2)
    const text = 'Two views, one receipt.'
    const post = await b.ok('social.publish', { sku: 'coast', body: text })
    assert(ledger().Posts.some((p) => p.Account === 'jun' && p.Body === text))
    link.block(false)
    await until(() => link.ready(), 'new channels')
    await until(() => connection('online'), 'reauthorized channels')
    await changed(a, 'gallery', 'total', 2)
    await changed(a, 'social', 'sequence', post.sequence)
    const reconnect = link.log.slice(reconnectMark).map((m) => m.action)
    assert(reconnect.includes('/api/session'))
    assert(reconnect.includes('hello') && reconnect.includes('/api/events'))
    const initial = await a.page.evaluate(() => {
      const values = []
      const detach = window.owner.controller.watch((s) => {
        values.push([s.gallery.rows[0].total, s.social.rows[0].sequence, s.market.rows[0].orders.length])
      })
      detach()
      return values
    })
    assert.deepEqual(initial, [[2, post.sequence, 1]])
    step = 'logout with a response in flight'
    await a.page.evaluate(() => {
      window.previousOffer = offer('market', 'market.adjust')
      if (!previousOffer) throw Error('missing pre-logout action')
    })
    const response = link.hold('market.read')
    // Handle the pending rejection in the same realm as the caller. Returning
    // a rejected page.evaluate promise to the driver can itself emit pageerror.
    const reading = a.page.evaluate(async () =>
      window.perform('market', 'market.read', {}).then(
        () => null,
        (error) => error.code,
      ),
    )
    await response.reached()
    const sibling = await a.context.newPage()
    await sibling.goto(link.url + '/probe')
    const status = await sibling.evaluate(async () => {
      const { id } = await (await fetch('/api/me')).json()
      const response = await fetch('/api/logout', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Kkwari-Session': id },
        body: '{}',
      })
      return response.status
    })
    assert.equal(status, 204)
    const revoked = () =>
      a.page.evaluate(
        () =>
          owner.actor === undefined &&
          owner.connection.getSnapshot() === undefined &&
          owner.connection.getServerSnapshot() === undefined &&
          Object.keys(owner.controller.getSnapshot()).length === 0 &&
          Object.keys(owner.controller.getServerSnapshot()).length === 0,
      )
    await until(revoked, 'all tasks revoked')
    response.pass()
    const interrupted = await reading
    assert.equal(interrupted, 'CLOSED')
    assert(await revoked())
    const count = link.log.length
    const previous = await a.page.evaluate(async () =>
      owner.controller.send(previousOffer, { sku: 'blue', direction: 'add' }).then(
        () => null,
        (error) => error.code,
      ),
    )
    assert.equal(previous, 'FORBIDDEN')
    assert.deepEqual(link.log.slice(count), [])
    assert.equal(ledger().Orders.length, 1)
    for (const c of clients) assert.deepEqual(c.errors, [])
    return {
      blockedLocal: 12,
      http: 0,
      ws: 0,
      delayed: [31000, 84000],
      orderTrace,
      voteTrace,
      orders: 1,
      orderKrw: order.Amount,
      reattached: initial[0],
      revoked: true,
      connection: ['online', 'reconnecting', 'online'],
      interrupted,
      savedOffer: previous,
    }
  } catch (error) {
    const primary = clients[0]
    if (primary) {
      const channels = await primary.page.evaluate(() => owner.connection?.getSnapshot()).catch(() => null)
      error.message +=
        ' channels=' + JSON.stringify({ open: primary.link.counts(), channels, errors: primary.errors })
    }
    const details =
      '[' +
      step +
      '] ' +
      error.message +
      '; primary outbound: ' +
      clients[0]?.link.log
        .map((m) => m.action)
        .slice(-26)
        .join(', ')
    throw Error(details, { cause: error })
  } finally {
    await Promise.all(clients.map((c) => c.close()))
  }
}
