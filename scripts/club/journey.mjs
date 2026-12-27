// Run on a fresh Go data file and an unmodified installation. Only UI controls
// issue commands. The ledger is a second observer, never a source of fixtures.
import assert from 'node:assert/strict'

const by = (page, id) => page.getByTestId(id)
const click = (page, id) => by(page, id).click()
const shown = (page, id, hasText) => by(page, id).filter({ hasText }).waitFor()
const gone = (page, id) => by(page, id).waitFor({ state: 'detached' })
const enabled = (page, id) => by(page, id).and(page.locator(':enabled')).waitFor()
const pressed = (page, id, value) =>
  by(page, id).and(page.locator('[aria-pressed="' + value + '"]')).waitFor()

async function unavailable(page, ...ids) {
  for (const id of ids)
    assert.equal(await by(page, id).and(page.locator(':enabled')).count(), 0, id + ' must not be offered')
}

async function home(page) {
  await Promise.all(['market', 'social', 'pulse', 'gallery'].map((id) =>
    by(page, id).and(page.locator('[data-sequence]')).waitFor()))
}

async function signIn(page, actor, code) {
  await by(page, 'login-name').selectOption(actor)
  await shown(page, 'login-submit')
  assert.equal(page.workers().length, 0, 'no engine before login')
  if (actor === 'mina') {
    await by(page, 'login-code').fill('not-the-issued-code')
    const [rejection] = await Promise.all([
      page.waitForResponse((r) => new URL(r.url()).pathname === '/api/login'),
      click(page, 'login-submit'),
    ])
    assert.equal(rejection.status(), 401)
    await shown(page, 'login-error', /코드/)
    assert.equal(await by(page, 'login-code').inputValue(), '')
    assert.equal(page.workers().length, 0)
  }
  await by(page, 'login-code').fill(code)
  await click(page, 'login-submit')
}

async function open(context, url, actor, code, errors, documents) {
  const page = await context.newPage()
  const record = { workers: [], wasm: 0 }
  documents.push(record)
  page.on('pageerror', (error) => errors.push(actor + ': ' + error.message))
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    // No cookie on the entry page and one deliberately rejected login.
    if (/Failed to load resource.*401/.test(message.text()) &&
        /\/api\/(me|login)$/.test(message.location().url)) return
    errors.push(actor + ': ' + message.text())
  })
  page.on('worker', (worker) => record.workers.push(new URL(worker.url()).pathname))
  const failed = new Set()
  page.on('response', (response) => {
    const { pathname } = new URL(response.url())
    if (pathname === '/kkwari/engine.wasm') record.wasm++
    if (response.status() >= 400 && !['/api/me', '/api/login'].includes(pathname))
      failed.add(response.request().method() + ' ' + pathname + ' ' + response.status())
  })
  await page.goto(url)
  assert.equal(page.url(), new URL('/', url).href)
  assert.match(await page.title(), /Print Club/)
  if (code) await signIn(page, actor, code)
  // Report a rejected session or bootstrap failure as soon as the UI does.
  const problem = page.getByRole('alert').filter({ hasText: /\S/ })
  await by(page, 'market').or(problem).first().waitFor()
  if (await problem.isVisible()) throw new Error([actor, await problem.innerText(), ...failed].join(' '))
  await home(page)
  const cookies = await context.cookies(new URL('/api/session', url).href)
  assert.equal(cookies.length, 1)
  assert.equal(cookies[0].httpOnly, true)
  await page.locator('#account').getByText(actor, { exact: true }).waitFor()
  assert.equal(page.url(), new URL('/', url).href)
  assert.equal(page.workers().length, 1)
  // Some Playwright engines omit Worker fetches from the page network log.
  if (!record.wasm) {
    record.timing = await page.workers()[0].evaluate(() =>
      performance.getEntriesByName(new URL('./engine.wasm', self.location.href).href, 'resource').length)
  }
  return page
}

const cart = (page, units, total) => Promise.all([
  shown(page, 'cart-units', new RegExp('^' + units + '장$')),
  shown(page, 'cart-total', new RegExp('^' + total + '원$')),
])
const stock = (page, amount) => page.getByRole('listitem').filter({ has: by(page, 'add-blue') })
  .getByText('남은 수량 ' + amount + '장', { exact: true }).waitFor()

function checkOrder(db, stage, blue) {
  assert.equal(db.Orders.length, 1)
  const [{ Number: number, Account, Amount, Stage, Items }] = db.Orders
  assert.deepEqual([Account, Amount, Stage, Items], ['mina', 56_000, stage, { blue: 2 }])
  assert.equal(db.Available.blue, blue)
  assert.deepEqual(db.Carts.mina.Items, {})
  assert.deepEqual(db.Carts.jun.Items, {})
  return number
}

async function shop({ mina, sibling, jun, ledger }) {
  await click(sibling, 'nav-market')
  await stock(sibling, 84)
  assert.equal(ledger().Available.blue, 84)
  await cart(mina, 0, '0')
  await unavailable(mina, 'review', 'order')
  await chart(jun, false)
  await click(mina, 'add-blue')
  await Promise.all([cart(mina, 1, '31,000'), cart(sibling, 1, '31,000')])
  assert.deepEqual(ledger().Carts.mina.Items, { blue: 1 })
  await click(mina, 'review')
  await enabled(mina, 'order')
  await click(mina, 'back')
  await enabled(mina, 'review')
  await click(mina, 'review')
  await enabled(mina, 'order')
  await cart(mina, 1, '31,000')

  // A different tab edits the cart during review. The old order must vanish
  // without a click, and the new quote must require a separate confirmation.
  await click(sibling, 'cart-add-blue')
  await Promise.all([cart(mina, 2, '56,000'), cart(sibling, 2, '56,000'), cart(jun, 0, '0')])
  await gone(mina, 'order')
  await shown(mina, 'market', /새 금액/)
  const before = ledger()
  assert.equal(before.Orders.length, 0)
  assert.deepEqual(before.Carts.mina.Items, { blue: 2 })
  assert.deepEqual(before.Carts.jun.Items, {})
  await click(mina, 'review')
  await enabled(mina, 'order')
  await cart(mina, 2, '56,000')
  await click(mina, 'order')
  await Promise.all([cart(mina, 0, '0'), cart(sibling, 0, '0'), stock(sibling, 82), chart(jun, true)])
  const number = checkOrder(ledger(), 'ordered', 82)
  const sale = 'order-' + number
  await click(mina, 'nav-orders')
  await shown(mina, sale, /주문 접수/)
  await shown(mina, sale, /56,000원/)
  await click(jun, 'nav-orders')
  await shown(jun, 'market', /아직 주문한 프린트가 없습니다/)
  assert.equal(await by(jun, sale).count(), 0)
  await click(jun, 'nav-home')
  await click(sibling, 'nav-home')
  await chart(sibling, true)
  await click(jun, 'range-5')
  await pressed(jun, 'range-5', true)
  await click(jun, 'metric-amountKrw')
  await by(jun, 'chart').getByRole('img', { name: /매출/ }).waitFor()
  await chart(jun, true)
  await click(jun, 'pause')
  await enabled(jun, 'resume')
  const paused = await by(jun, 'pulse').getAttribute('data-sequence')

  await click(mina, 'cancel-' + number)
  await click(mina, 'cancel-confirm')
  await shown(mina, sale, /취소 완료/)
  await unavailable(mina, 'cancel-' + number)
  await chart(sibling, false)
  await click(sibling, 'nav-market')
  await stock(sibling, 84)
  assert.equal(checkOrder(ledger(), 'cancelled', 84), number)
  await chart(jun, true)
  assert.equal(await by(jun, 'pulse').getAttribute('data-sequence'), paused)
  await click(jun, 'resume')
  await enabled(jun, 'pause')
  await chart(jun, false)
  await pressed(jun, 'range-5', true)
  await pressed(jun, 'metric-amountKrw', true)
  await click(mina, 'nav-home')
}

async function feed({ mina, jun, sibling, ledger }) {
  const post = '블루 가든 <em>첫 전시</em> 🌿'
  const reply = '두 장을 나란히 걸어 볼까요?'
  const draft = '작성 중인 글'
  await by(jun, 'post-body').fill(draft)
  await by(mina, 'post-body').fill(post)
  await by(mina, 'post-sku').selectOption('blue')
  await click(mina, 'publish')
  await Promise.all([mina, jun].map((page) => page.getByText(post, { exact: true }).waitFor()))
  const saved = () => {
    const posts = ledger().Posts.filter((item) => item.Body === post)
    assert.equal(posts.length, 1)
    return posts[0]
  }
  const { ID: id, Account, SKU } = saved()
  assert.deepEqual([Account, SKU], ['mina', 'blue'])
  const card = 'post-' + id
  await shown(jun, card, /블루 가든/)
  assert.equal(await by(jun, card).locator('em').count(), 0)
  await enabled(mina, 'delete-' + id)
  await unavailable(jun, 'delete-' + id)
  assert.equal(await by(jun, 'post-body').inputValue(), draft)
  await click(jun, 'sort-popular')
  await pressed(jun, 'sort-popular', true)
  await click(jun, 'like-' + id)
  await Promise.all([mina, jun].map((page) => shown(page, 'like-' + id, /^1$/)))
  await pressed(mina, 'like-' + id, false)
  await pressed(jun, 'like-' + id, true)
  await click(jun, 'replies-' + id)
  await by(jun, 'comment-body-' + id).fill(reply)
  await click(jun, 'comment-' + id)
  await shown(mina, 'replies-' + id, /^1$/)
  await click(mina, 'replies-' + id)
  await by(mina, card).getByText(reply, { exact: true }).waitFor()
  await shown(jun, 'pulse-interactions', /^3건$/)
  assert.equal(await by(jun, 'post-body').inputValue(), draft)
  const { Hearts, Comments } = saved()
  assert.deepEqual(Hearts, { jun: true })
  assert.deepEqual(Comments.map((item) => [item.Account, item.Body]), [['jun', reply]])

  // The sibling had only the shop mounted throughout the conversation.
  assert.equal(await by(sibling, 'social').count(), 0)
  await click(sibling, 'nav-home')
  await shown(sibling, card, /첫 전시/)
  await shown(sibling, 'replies-' + id, /^1$/)
  await pressed(sibling, 'like-' + id, false)
  return post
}

async function chart(page, sold) {
  await shown(page, 'pulse-orders', sold ? /^1건$/ : /^0건$/)
  await shown(page, 'pulse-revenue', sold ? /^56,000원$/ : /^0원$/)
  await by(page, 'chart').getByRole('img').waitFor()
}

async function ballot({ mina, jun, curator, sibling, ledger }) {
  const screens = [mina, jun, curator, sibling]
  const voters = [mina, jun, sibling]
  const check = async (round, open, votes, blue, coast) => {
    await Promise.all(screens.map(async (page) => {
      await shown(page, 'vote-round', new RegExp('^' + round + '회$'))
      await shown(page, 'vote-total', new RegExp('^' + Object.keys(votes).length + '명$'))
      await shown(page, 'votes-blue', new RegExp('^' + blue + '표'))
      await shown(page, 'votes-coast', new RegExp('^' + coast + '표'))
      await shown(page, 'votes-sun', /^0표/)
      await shown(page, 'vote-state', open ? /^진행 중$/ : /^마감$/)
    }))
    const g = ledger().Gallery
    assert.deepEqual([g.Round, g.Open, g.Votes], [round, open, votes])
  }
  await check(1, true, {}, 0, 0)
  await enabled(curator, 'finish')
  await unavailable(curator, 'cast-blue', 'cast-coast', 'cast-sun', 'next')
  for (const page of voters) await unavailable(page, 'finish', 'timer', 'next')
  await click(mina, 'cast-blue')
  await check(1, true, { mina: 'blue' }, 1, 0)
  await pressed(sibling, 'cast-blue', true)
  await pressed(jun, 'cast-blue', false)
  await click(jun, 'cast-coast')
  await check(1, true, { mina: 'blue', jun: 'coast' }, 1, 1)
  await pressed(mina, 'cast-coast', false)
  await pressed(jun, 'cast-coast', true)
  await click(mina, 'cast-coast')
  const votes = { mina: 'coast', jun: 'coast' }
  await check(1, true, votes, 0, 2)
  await pressed(mina, 'cast-blue', false)
  await pressed(mina, 'cast-coast', true)
  await unavailable(mina, 'cast-coast')
  await by(curator, 'timer-seconds').fill('120')
  await click(curator, 'timer')
  await Promise.all(screens.map((page) => shown(page, 'vote-state', /^[1-9]\d*초 남음$/)))
  const timed = ledger().Gallery
  assert.ok(timed.Open && timed.Remaining > 0 && timed.Remaining <= 120)
  await click(curator, 'finish')
  await check(1, false, votes, 0, 2)
  for (const page of voters) {
    await shown(page, 'votes-coast', /1위.*내 선택/)
    await unavailable(page, 'cast-blue', 'cast-coast', 'cast-sun', 'finish', 'next')
  }
  assert.doesNotMatch(await by(curator, 'votes-coast').innerText(), /내 선택/)
  await click(curator, 'next')
  await check(2, true, {}, 0, 0)
  for (const page of voters) {
    await pressed(page, 'cast-coast', false)
    await enabled(page, 'cast-coast')
  }
  await enabled(curator, 'timer')
}

async function revoke({ sibling, mina, jun, curator }, post) {
  await home(mina)
  await by(mina, 'post-body').fill('저장하지 않은 초안')
  const draft = await by(mina, 'post-body').elementHandle()
  await click(sibling, 'logout')
  await Promise.all([shown(sibling, 'login-submit'), shown(mina, 'session-ended')])
  for (const id of ['market', 'social', 'pulse', 'gallery', 'logout', 'nav-home', 'post-body', 'cast-blue'])
    assert.equal(await by(mina, id).count(), 0, id + ' after logout')
  assert.equal(await mina.getByText(post, { exact: true }).count(), 0)
  assert.deepEqual(await draft.evaluate((node) => [node.isConnected, node.value, node.disabled]), [false, '', true])
  await enabled(mina, 'retry')
  await click(jun, 'range-15')
  await pressed(jun, 'range-15', true)
  await enabled(jun, 'cast-blue')
  await enabled(curator, 'finish')
}

export async function journey({ browser, browserFor = () => browser, url, codes, ledger }) {
  const contexts = [], errors = [], documents = []
  let step = 'login'
  try {
    const login = async (actor, width) => {
      const context = await browserFor(actor).newContext({ locale: 'ko-KR', viewport: { width, height: 844 } })
      contexts.push(context)
      context.setDefaultTimeout(12_000)
      return open(context, url, actor, codes[actor], errors, documents)
    }
    const mina = await login('mina', 1366)
    const sibling = await open(mina.context(), url, 'mina', undefined, errors, documents)
    const jun = await login('jun', 390)
    const curator = await login('curator', 1200)
    const club = { mina, sibling, jun, curator, ledger }
    step = 'cart, order and chart'
    await shop(club)
    step = 'feed and replies'
    const post = await feed(club)
    step = 'voters and curator'
    await ballot(club)
    step = 'sibling logout'
    await revoke(club, post)
    step = 'final ledger and browser checks'
    const db = ledger()
    checkOrder(db, 'cancelled', 84)
    const writes = Object.entries(db.Operations).map(([key, op]) => key.split('/')[0] + ' ' + op.Action)
    assert.deepEqual(writes.sort(), [
      'mina market.adjust', 'mina market.adjust', 'mina market.order', 'mina market.cancel',
      'mina social.publish', 'jun social.like', 'jun social.comment',
      'mina gallery.cast', 'jun gallery.cast', 'mina gallery.cast',
      'curator gallery.timer', 'curator gallery.finish', 'curator gallery.next',
    ].sort())
    for (const record of documents) {
      assert.deepEqual(record.workers, ['/kkwari/worker.mjs'])
      assert.equal(record.wasm || record.timing, 1, 'one Wasm resource per signed-in document')
    }
    assert.deepEqual(errors, [])
    return {
      documents: documents.length,
      workers: documents.flatMap((r) => r.workers).length,
      wasmResources: documents.reduce((n, r) => n + (r.wasm || r.timing), 0),
      writes: writes.length, orders: db.Orders.length, amountKrw: db.Orders[0].Amount,
      stage: db.Orders[0].Stage, stock: db.Available.blue,
      comments: db.Posts.find((p) => p.Body === post).Comments.length,
      round: db.Gallery.Round, jsErrors: errors.length,
    }
  } catch (error) {
    let message = [step, error.message, ...errors].join('\n')
    for (const code of Object.values(codes)) message = message.replaceAll(code, '[redacted]')
    throw new Error(message)
  } finally {
    await Promise.all(contexts.map((context) => context.close()))
  }
}
