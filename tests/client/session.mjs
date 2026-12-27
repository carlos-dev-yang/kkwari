// The only altered traffic is a damaged or reduced session. All grants,
// writes, visible results and recovery traffic otherwise come from Go.
import assert from 'node:assert/strict'
import { suite, button, until } from './support.mjs'

const member = {
  market: ['customer'],
  pulse: ['observer'],
  social: ['member'],
  gallery: ['audience', 'voter'],
}
const expected = {
  seoyun: member,
  daon: member,
  seoyeon: member,
  curator: { gallery: ['audience', 'curator'] },
  wall: { gallery: ['audience'] },
}
await suite(
  async ({ context, origins, logs, create, start, stop }) => {
    for (const [actor, origin] of Object.entries(origins)) {
      const r = await fetch(origin + '/v1/session')
      assert.equal(r.status, 200)
      assert.match(r.headers.get('cache-control'), /no-store/)
      const data = await r.json()
      assert.equal(data.actor, actor)
      assert.equal(data.protocol, 'relay.session/1')
      assert.deepEqual(data.permissions, expected[actor])
    }
    const key = '**/v1/session'
    async function intercept(page, damage) {
      await page.route(
        key,
        async (route) => {
          const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 })
          const session = await response.json()
          const body = damage(session)
          await route.fulfill({ response, body: typeof body === 'string' ? body : JSON.stringify(session) })
        },
        { times: 1 },
      )
    }
    const damage = [
      (s) => '{"actor":"seoyun",' + JSON.stringify(s).slice(1),
      (s) => {
        s.permissions.market = ['not-a-grant']
      },
      (s) => {
        s.permissions.market = ['customer', 'customer']
      },
      (s) => {
        s.permissions.market = [1]
      },
      (s) => {
        delete s.permissions.market
      },
      (s) => {
        s.permissions.social = ['customer']
      },
      (s) => {
        s.permissions.pulse = []
      },
      (s) => {
        s.permissions.gallery = ['voter']
      },
      (s) => {
        s.permissions.another = ['customer']
      },
      (s) => {
        s.protocol = 'relay.session/2'
      },
      (s) => {
        s.links[0].url = 'http://127.0.0.1:1/vote'
      },
    ]
    for (const invalid of damage) {
      const p = await context.newPage()
      const offset = logs().length
      await intercept(p, invalid)
      await p.goto(origins.seoyun + '/room')
      await button(p, '다시 연결').waitFor({ timeout: 3200 })
      assert.equal(await p.locator('.cart').count(), 0)
      assert.deepEqual(
        logs()
          .slice(offset)
          .filter((x) => x.path.startsWith('/v1/'))
          .map((x) => x.path),
        ['/v1/session'],
      )
      await p.close()
    }
    const room = await create('seoyun', 'room')
    assert.doesNotMatch(
      await room
        .locator('body')
        .evaluate((el) => JSON.stringify(el.dataset) + JSON.stringify(el.querySelector('#app').dataset)),
      /permissions|customer|voter|audience/,
    )
    await stop()
    await room.locator('#network').waitFor()
    const active = Promise.withResolvers()
    await context.route(key, async (route) => {
      await active.promise
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 })
      const data = await response.json()
      // Same identity and UI labels, but lost permission to write.
      delete data.permissions.market
      await route.fulfill({ response, body: JSON.stringify(data) })
    })
    const marker = logs().length
    try {
      await start()
    } finally {
      active.resolve()
    }
    await room.locator('body[data-runtime="revoked"]').waitFor()
    await until(
      async () => (await room.locator('[data-total],[data-metric],article').count()) === 0,
      'discarded permission',
    )
    assert.equal(await button(room, '다시 연결').count(), 1)
    assert.deepEqual(
      logs()
        .slice(marker)
        .filter((x) => x.path !== '/v1/session'),
      [],
    )
    return {
      actors: 5,
      rejectedSessions: damage.length,
      sameAccountChangedGrants: true,
      unauthorizedConnections: 0,
    }
  },
  { restart: true, faults: ['socket', 'offline'] },
)
