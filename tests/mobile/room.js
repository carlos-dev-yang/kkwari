// Injected by an isolated WebView test only. Observe the real document and
// operate its public controls. No business API, engine or framework imports.
(() => {
  const report = (stage, info = {}) => {
    const payload = JSON.stringify({ stage, ...info })
    if (window.webkit?.messageHandlers?.check) window.webkit.messageHandlers.check.postMessage(payload)
    else console.log('kkwari-check ' + payload)
  }
  const fail = (reason) => report('failed', { reason: String(reason).slice(0, 125) })
  addEventListener('error', (e) => fail(e.message))
  addEventListener('unhandledrejection', (e) => fail(e.reason))
  const visibility = []
  document.addEventListener('visibilitychange', () => visibility.push(document.visibilityState))
  const element = (s) => document.querySelector(s)
  const total = (n) => element('[data-summary] [data-cart="' + n + '"]') && element('[data-part=shop] [data-total="' + n + '"]')
  const button = (s) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === s && !b.disabled)
  const counters = () => Object.fromEntries([...document.querySelectorAll('#kkwari-monitor dd')]
    .map((c) => [c.dataset.counter, Number(c.textContent)]))
  const wait = async (name, predicate) => {
    const start = Date.now()
    while (!predicate()) {
      if (name !== 'authority revoked' && element('.rt-closed')) throw Error(element('.rt-closed').textContent)
      if (Date.now() - start > 25000) throw Error(name + ' ' + document.body.innerText.slice(0, 78))
      await new Promise((resolve) => setTimeout(resolve, 32))
    }
  }
  const click = async (name) => {
    await wait(name, () => button(name))
    button(name).click()
  }
  const layout = async (name, count) => {
    const list = element('select[aria-label="라이브 룸 화면"]')
    list.value = name
    list.dispatchEvent(new Event('change', { bubbles: true }))
    await wait('readers ' + count, () => element('.room-count').textContent === '화면 구독 ' + count + '개')
  }
  const sameView = (engine) => {
    if (engine !== document.body.dataset.engine) throw Error('Engine replaced')
    if (document.documentElement.scrollWidth > innerWidth + 1) throw Error('Horizontal overflow')
  }
  async function run() {
    const needed = {
      promise: Promise.withResolvers, wellFormed: String.prototype.isWellFormed,
      clone: window.structuredClone, worker: window.Worker, any: window.AbortSignal?.any,
      timeout: window.AbortSignal?.timeout, uuid: window.crypto?.randomUUID,
    }
    report('started', {
      agent: navigator.userAgent,
      missing: Object.keys(needed).filter((key) => typeof needed[key] !== 'function'),
    })
    await wait('main', () => element('[data-part=feed] article') && element('[data-part=live] [data-metric]') &&
      element('[data-part=shop] [data-total="0"]'))
    const engine = document.body.dataset.engine
    if (!engine) throw Error('Missing Worker')
    const modules = document.body.dataset.modules.split(',').sort()
    await layout('both', 4)
    await wait('zero', () => total(0))
    await click('장바구니에 담기')
    await wait('one', () => total(31000))
    await click('금액 검토')
    await wait('review one', () => button('주문 확정'))
    sameView(engine)
    await layout('off', 0)
    if (element('[data-part],[data-summary]')) throw Error('Panels still mounted')
    report('detached', { modules, viewport: innerWidth })
    await wait('resume', () => window.kkwariPhase === 'resume')
    await wait('visible event on resume', () => visibility.length >= 2 && visibility.at(-1) === 'visible')
    await layout('both', 4)
    await wait('two', () => total(56000) && button('금액 검토') &&
      element('[data-part=feed]').textContent.includes('다른 화면에서 올린 글'))
    if (button('주문 확정')) throw Error('Stale review still active')
    sameView(engine)
    report('refreshed', { visibility, total: Number(element('[data-cart]').dataset.cart) })
    await wait('stopped', () => window.kkwariPhase === 'offline')
    const before = counters()
    const ms = performance.now()
    await click('금액 검토')
    await wait('confirm', () => button('주문 확정'))
    await click('수량 수정')
    await wait('return', () => button('금액 검토'))
    const delta = Object.fromEntries(Object.entries(counters()).map(([key, n]) => [key, n - before[key]]))
    report('local', { ms: Math.round(performance.now() - ms), delta })
    await wait('server', () => window.kkwariPhase === 'order')
    await click('금액 검토')
    await wait('confirm', () => button('주문 확정'))
    await layout('off', 0)
    await layout('summary', 1)
    await wait('review after detach', () => element('[data-cart="56000"]') && button('주문 확정'))
    await click('주문 확정')
    await wait('ordered', () => element('[data-cart="0"]'))
    await layout('both', 4)
    await wait('revenue', () => total(0) && element('[data-metric=revenueKrw][data-value="56000"]'))
    sameView(engine)
    report('ordered', { revenue: 56000 })
    await wait('offline notice', () => element('#network')?.hidden === false)
    report('disconnected')
    await wait('online again', () => element('#network')?.hidden === true &&
      element('[data-metric=revenueKrw][data-value="56000"]'))
    const store = [...document.querySelectorAll('nav a')].find((link) => link.textContent.trim() === '스토어')
    store.click()
    await click('내 주문')
    await click('전체 주문 보기')
    await wait('saved order', () => element('dialog[open]')?.textContent.includes('전체 주문 1건') &&
      element('dialog[open] [data-order]')?.textContent.includes('56,000원'))
    sameView(engine)
    const number = element('dialog[open] [data-order]').dataset.order
    report('complete', { number, enginePreserved: true, visibility })
    // WKWebView can update visibilityState before dispatching the event.
    // Keep both assertions and wait for the callback before copying its log.
    await wait('authority revoked', () => visibility.length >= 4 && visibility.at(-1) === 'visible' &&
      document.visibilityState === 'visible' &&
      document.body.dataset.runtime === 'revoked' &&
      !element('[data-total],[data-metric],[data-order],[data-cart],article,dialog[open],textarea') &&
      !button('주문 확정') && !button('게시하기'))
    report('revoked', { visibility })
  }
  run().catch(fail)
})()
