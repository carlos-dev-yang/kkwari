// Correlate actual DOM commits with independent Go HTTP observations. A
// final-value check misses one-frame blanks, stale responses or mixed rows.
// All content stays in memory. Only counts are persisted in evidence.
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'

function observeDom(screen) {
  const number = (node) => {
    const digits = node?.textContent.replace(/[^0-9]/g, '')
    return digits ? Number(digits) : null
  }
  const query = (s) => [...document.querySelectorAll(s)]
  const row = () => {
    switch (screen) {
      case 'shop':
        return {
          units: number(document.querySelector('.desktop-cart .cart-head h2 span')),
          totals: [...new Set(query('dd[data-total]').map(number))],
        }
      case 'feed':
        return query('article[data-post]')
          .map((p) => [
            p.dataset.post,
            p.querySelector('.post-copy')?.textContent,
            number(p.querySelector('.reaction')),
            p.querySelector('.reaction')?.getAttribute('aria-pressed') === 'true',
            number(p.querySelector('.post-tools [aria-expanded]')),
          ])
          .sort()
      case 'live':
        return {
          minutes: number(document.querySelector('.range button[aria-pressed=true]')),
          totals: Object.fromEntries(
            query('[data-metric]').map((el) => [el.dataset.metric, number(el.querySelector('strong'))]),
          ),
          sales: query('tr[data-sku]').map((tr) => [
            tr.dataset.sku,
            ...Array.from(tr.querySelectorAll('td'), number),
          ]),
        }
    }
  }
  const samples = []
  let affected = 0,
    last = ''
  function record() {
    affected++
    const main = document.querySelector('main')
    const value = JSON.stringify({
      sequence: Number(main?.dataset.sequence) || null,
      busy: main?.getAttribute('aria-busy'),
      row: row(),
    })
    if (last !== value) samples.push(JSON.parse(value))
    last = value
  }
  const observer = new MutationObserver(record)
  observer.observe(document.getElementById('app'), {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['aria-busy', 'aria-pressed', 'data-sequence'],
  })
  record()
  return () => {
    observer.disconnect()
    return { affected, samples }
  }
}

// Recompute the selected values from wire data, not the projected frame.
// Identify permitted values by actor, surface and server data revision.
// Live samples at the same revision can differ while the clock advances.
function expected(screen, data) {
  switch (screen) {
    case 'shop': {
      let units = 0,
        due = 0
      for (const item of data.products) {
        units += item.quantity
        due += item.unitKrw * item.quantity
      }
      return { units, totals: [units > 0 && due < 50000 ? due + 3000 : due] }
    }
    case 'feed':
      return data.posts.map((p) => [p.postId, p.body, p.likes, p.liked, p.replyCount]).sort()
    case 'live': {
      const sum = (key) => data.samples.reduce((n, s) => n + s[key], 0)
      return {
        minutes: data.minutes,
        totals: {
          requestCount: sum('requests'),
          orderCount: sum('orders'),
          revenueKrw: sum('amountKrw'),
          actionCount: sum('interactions'),
        },
        sales: data.sales.map((p) => [p.sku, p.sold, p.sold * p.unitKrw, p.available]),
      }
    }
  }
}

export function frameAudit() {
  const byRevision = new Map()
  const observers = new Map()
  const results = []
  return {
    response({ actor, action, status, data }) {
      if (status !== 200) return
      const screen = { market: 'shop', social: 'feed', pulse: 'live' }[action.split('.')[0]]
      const key = [actor, screen, data.revision].join('/')
      const rows = byRevision.get(key) ?? []
      rows.push(expected(screen, data))
      byRevision.set(key, rows)
    },
    async attach(page, screen, actor = 'seoyun') {
      const stop = await page.evaluateHandle(observeDom, screen)
      observers.set(page, { stop, screen, actor })
    },
    async detach(page) {
      const { stop, screen, actor } = observers.get(page)
      observers.delete(page)
      const { affected, samples } = await stop.evaluate((read) => read())
      await stop.dispose()
      let last = 0
      for (const { sequence, row } of samples) {
        assert.ok(
          sequence > 0 && sequence >= last,
          screen + ' blank or rolled back from ' + last + ' to ' + sequence,
        )
        const key = [actor, screen, sequence].join('/')
        const allowed = byRevision.get(key)
        assert.ok(allowed, key + ' is missing an HTTP observation')
        if (!allowed.some((value) => isDeepStrictEqual(value, row)))
          assert.deepEqual(row, allowed.at(-1), key + ' torn DOM')
        last = sequence
      }
      results.push({
        screen,
        actor,
        observations: affected,
        states: samples.length,
        busy: samples.filter((v) => v.busy === 'true').length,
        first: samples[0].sequence,
        last,
      })
    },
    async finish() {
      for (const page of observers.keys()) await this.detach(page)
      return results.splice(0)
    },
  }
}
