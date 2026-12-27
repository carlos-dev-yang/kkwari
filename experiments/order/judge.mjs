// Independent observations and constants from acceptance.ko.md.
// No imports from an implementation, generated contracts or captured results.
import assert from 'node:assert/strict'

const quotes = [
  [0, 0, 0, 0],
  [1, 28000, 3000, 31000],
  [2, 56000, 0, 56000],
]

export async function inspect(page, units, {
  review = false, refresh = false, pending = false, ack = '없음', checked = '', orders = [],
} = {}) {
  const shown = await page.evaluate(() => {
    const pick = selector => document.querySelector(selector)
    return {
      quote: ['units', 'subtotal', 'shipping', 'total'].map(key => Number(pick('[data-' + key + ']').textContent)),
      title: pick('h1').textContent,
      notice: pick('[role=status]').textContent,
      actions: [...document.querySelectorAll('article button:enabled')].map(b => b.id),
      ack: pick('[data-ack]').dataset.ack,
      checked: pick('[data-checked]').textContent,
      orders: [...document.querySelectorAll('li')].map(item => item.textContent),
    }
  })
  const actions = pending ? ['status']
    : review ? (refresh ? ['back'] : ['back', 'order'])
    : refresh ? ['review'] : units ? ['add', 'review'] : ['add']
  assert.deepEqual(shown, {
    quote: quotes[units], title: review ? '주문 확인' : '장바구니',
    notice: refresh ? '최신 금액 확인 중' : '', actions, ack, checked, orders,
  })
  return shown.quote[3]
}

// A second, deliberately wrong expectation tests the diagnostic itself.
export function diagnose(total) {
  assert.throws(() => assert.equal(total, 31001, 'one print / total'),
    e => e.actual === 31000 && e.expected === 31001 && e.message.includes('one print / total'))
}

export function observe(page) {
  const calls = [], faults = [], workers = [], lost = []
  const responded = new WeakMap()
  page.on('response', response => responded.set(response.request(), response.status()))
  page.on('worker', w => workers.push(w))
  page.on('pageerror', error => faults.push(error.message))
  page.on('requestfailed', r => {
    const path = new URL(r.url()).pathname.replace(/\/operations\/.+$/, '/operations/:id')
    lost.push({ path, code: r.failure()?.errorText, status: responded.get(r) })
  })
  page.on('request', r => {
    const path = new URL(r.url()).pathname
    if (path.startsWith('/v1/')) calls.push({ path, method: r.method(), body: r.postDataJSON() })
  })
  return { calls, faults, workers, lost }
}

export function loaded(id, logs) {
  const bytes = { html: 0, page: 0, sdk: 0, worker: 0, wasm: 0 }
  const unique = new Set()
  for (const { path, status, bytes: n } of logs) {
    assert.ok(!unique.has(path), 'duplicate startup request ' + path)
    unique.add(path)
    if (path.startsWith('/v1/')) continue
    assert.equal(status, 200)
    if (path === '/shop') bytes.html += n
    else if (path === '/assets/order.js') bytes.page += n
    else if (path === '/assets/worker.js') bytes.worker += n
    else if (/^\/engine\/market-\w+\.wasm$/.test(path)) bytes.wasm += n
    else if (/^\/assets\/(kkwari|chunk-[\w-]+)\.js$/.test(path)) bytes.sdk += n
    else assert.fail('unexpected asset ' + path)
  }
  assert.ok(bytes.html && bytes.page && bytes.worker)
  assert.equal(unique.has('/assets/kkwari.js'), id === 'C')
  assert.equal(bytes.sdk > 0, id === 'C')
  assert.equal(bytes.wasm > 0, id === 'C')
  assert.deepEqual([...unique].filter(p => p.startsWith('/v1/')).sort(),
    ['/v1/changes/stream', '/v1/session', '/v1/store'])
  return { ...bytes, total: Object.values(bytes).reduce((a, b) => a + b, 0) }
}

export function saved(db, count) {
  const orders = db.Orders ?? []
  assert.equal(orders.length, count)
  const receipts = Object.values(db.Operations).filter(r => r.Outcome === 'order')
  assert.equal(receipts.length, count)
  for (const o of orders) {
    assert.equal(o.Account, 'seoyun')
    assert.deepEqual(o.Items, { blue: 2 })
    assert.equal(o.Amount, 56000)
    assert.ok(receipts.some(r => r.Domain === 'market' && r.Subject === o.Number))
  }
  assert.equal(new Set(orders.map(o => o.Number)).size, count)
  return orders.map(o => o.Number)
}

export function verifyCalls({ calls, faults, workers }, db, lookups, number) {
  assert.deepEqual(faults, [])
  assert.equal(workers.length, 1)
  const reads = calls.filter(x => x.method === 'GET' && !x.path.includes('/operations/'))
  assert.deepEqual(reads.map(x => x.path).sort(), ['/v1/changes/stream', '/v1/session', '/v1/store', '/v1/store'])
  const writes = calls.filter(x => x.method !== 'GET')
  assert.deepEqual(writes.map(x => [x.method, x.path]), [['PUT', '/v1/cart'], ['POST', '/v1/orders']])
  const { reference: cartKey, ...cart } = writes[0].body
  assert.deepEqual(cart, { cartRevision: 1, quantity: 1, sku: 'blue' })
  assert.equal(db.Operations['seoyun/' + cartKey]?.Outcome, 'cart')
  const { reference, ...order } = writes[1].body
  assert.deepEqual(order, { cartRevision: 3, dueKrw: 56000 })
  assert.ok(reference && reference !== writes[0].body.reference)
  assert.equal(db.Operations['seoyun/' + reference]?.Subject, number)
  const checks = calls.filter(x => x.path.startsWith('/v1/store/operations/'))
  assert.equal(checks.length, lookups)
  assert.ok(checks.every(x => x.method === 'GET' && x.path === '/v1/store/operations/' + reference))
  return reference
}

export async function transfers({ lost, workers }) {
  // Compare the Worker's own resource timing with the automation events.
  // Keep the two deliberate losses separate from all successful responses.
  const reads = await workers[0].evaluate(() => performance.getEntriesByType('resource')
    .filter(r => new URL(r.name).pathname.startsWith('/v1/'))
    .map(r => ({
      path: new URL(r.name).pathname.replace(/\/operations\/.+$/, '/operations/:id'),
      status: r.responseStatus, bytes: r.decodedBodySize,
    })))
  const resets = ['/v1/orders', '/v1/store/operations/:id']
  const delivered = ['/v1/cart', '/v1/session', '/v1/store', '/v1/store', '/v1/store/operations/:id']
  assert.equal(reads.length, delivered.length + resets.length)
  assert.deepEqual(reads.filter(r => r.status === 0 && r.bytes === 0).map(r => r.path), resets)
  assert.deepEqual(reads.filter(r => r.status === 200 && r.bytes > 0).map(r => r.path).sort(), delivered)
  assert.deepEqual(lost.filter(e => !e.status), resets.map(path => ({
    path, code: 'net::ERR_CONNECTION_RESET', status: undefined,
  })))
  // Chromium sometimes emits requestfailed even for a 200 with a non-empty
  // body consumed by this Worker. Record that disagreement separately.
  const after200 = lost.filter(e => e.status)
  for (const e of after200) {
    assert.equal(e.status, 200)
    assert.equal(e.code, 'net::ERR_ABORTED')
    assert.ok(delivered.includes(e.path))
  }
  return after200.map(e => e.path)
}
