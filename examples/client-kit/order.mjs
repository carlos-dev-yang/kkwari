// @ts-check
import { startKkwari, readers, guidance, confirmed } from './kkwari.js'

/** @param {string} id */
function el(id) {
  const node = document.getElementById(id)
  if (!node) throw Error(id)
  return node
}
/** @param {string} id */
function button(id) {
  const node = el(id)
  if (!(node instanceof HTMLButtonElement)) throw Error(id)
  return node
}
const won = new Intl.NumberFormat('ko-KR')
const amount = /** @param {number} value */ (value) => won.format(value) + '원'
const back = button('back'), approve = button('approve')
const sheet = el('sheet')
let ended = false
/** @type {(() => void) | undefined} */
let detach

// Clear the old nodes before hiding or removing them. A consumer may retain them.
function clear() {
  for (const action of sheet.querySelectorAll('button')) {
    action.disabled = true
    action.onclick = null
    action.removeAttribute('aria-label')
  }
  for (const field of sheet.querySelectorAll('dd, #change, #approve, .item strong, .item span, .quantity'))
    field.textContent = ''
  for (const art of sheet.querySelectorAll('[data-sku]')) art.removeAttribute('data-sku')
  delete el('total').dataset.total
  el('products').replaceChildren()
  el('message').textContent = ''
  el('error').textContent = ''
  back.hidden = true
  sheet.hidden = true
}

/** @param {unknown} reason */
function stop(reason) {
  if (ended) return
  ended = true
  detach?.()
  detach = undefined
  clear()
  if (reason === 'pagehide') return
  const p = document.createElement('p')
  p.setAttribute('role', 'alert')
  p.textContent = reason === 'FORBIDDEN'
    ? '접근 권한이 바뀌었습니다. 새로고침해 주세요.'
    : '주문 화면을 열 수 없습니다. 새로고침해 주세요.'
  document.querySelector('main')?.replaceChildren(p)
}
window.addEventListener('pagehide', () => stop('pagehide'), { once: true })

async function start() {
  const owner = await startKkwari('shop', {
    observe(event) {
      if (event.type === 'terminal') stop(event.code)
    },
  })
  if (ended) return
  const { shop } = readers(owner.controller)
  /**
   * @param {HTMLButtonElement} action
   * @param {(() => Promise<import('./kkwari.js').Receipt>) | undefined} run
   */
  function bind(action, run, order = false) {
    action.disabled = !run
    if (!run) {
      action.onclick = null
      return
    }
    const submit = async () => {
      if (ended || action.onclick !== submit) return
      try {
        el('message').textContent = ''
        const receipt = await run()
        if (!order || ended) return
        if (await confirmed(receipt) && !ended) el('message').textContent = '주문을 접수했습니다.'
      } catch {
        if (!ended) el('message').textContent = '최신 내용을 확인한 뒤 다시 눌러 주세요.'
      }
    }
    action.onclick = submit
  }

  // Render one coherent task frame. Buttons capture the actual shown offer.
  detach = shop.view.watch((view) => {
    if (ended) return
    if (!view || (!view.row && !view.code)) return clear()
    const { row, mutate } = view
    const { retry, confirming } = guidance(view)
    el('error').textContent = view.code ? (confirming
      ? '저장 여부를 확인해 주세요. 주문은 다시 보내지 않습니다.'
      : '최신 값을 받아오지 못했습니다.') : ''
    sheet.hidden = false
    el('loading').hidden = true
    const list = el('products')
    const model = el('product')
    if (!(model instanceof HTMLTemplateElement)) throw Error('product')
    const products = row?.products ?? []
    for (const [i, p] of products.entries()) {
      if (!list.children[i]) list.append(model.content.cloneNode(true))
      const li = /** @type {HTMLLIElement} */ (list.children[i])
      const title = li.querySelector('strong'), price = li.querySelector('.item span')
      const count = li.querySelector('.quantity'), art = li.querySelector('.art')
      if (!title || !price || !count || !(art instanceof HTMLElement)) throw Error(p.sku)
      art.dataset.sku = p.sku
      title.textContent = p.title
      price.textContent = amount(p.unitKrw)
      count.textContent = String(p.quantity)
      const adjust = mutate.adjust
      for (const direction of /** @type {const} */ (['less', 'add'])) {
        const action = li.querySelector('.' + direction)
        if (!(action instanceof HTMLButtonElement)) throw Error(direction)
        const add = direction === 'add'
        action.setAttribute('aria-label', p.title + (add ? ' 한 장 더하기' : ' 한 장 빼기'))
        bind(action, adjust && (add ? p.canAdd : p.canDecrease)
          ? () => adjust({ sku: p.sku, direction }) : undefined)
      }
    }
    while (list.children.length > products.length) list.lastElementChild?.remove()
    el('units').textContent = row ? row.units + '장' : '—'
    el('subtotal').textContent = row ? amount(row.subtotalKrw) : '—'
    el('shipping').textContent = !row?.units ? '—' : row.shippingKrw ? amount(row.shippingKrw) : '무료'
    el('terms').textContent = row ? '기본 ' + amount(row.baseShippingKrw) + ' · ' +
      amount(row.freeShippingFromKrw) + ' 이상 무료' : ''
    el('total').textContent = row ? amount(row.totalKrw) : '—'
    if (row) el('total').dataset.total = String(row.totalKrw)
    else delete el('total').dataset.total
    el('change').textContent = mutate.back && !mutate.order ? '최신 조건을 확인하고 있습니다.' :
      !row?.reviewInvalidatedAt ? '' :
      mutate.review ? '장바구니가 바뀌었습니다. 다시 검토해 주세요.' :
      row.units === 0 ? '장바구니가 비었습니다.' : '장바구니가 바뀌었습니다.'
    back.hidden = !row?.reviewing
    bind(back, mutate.back)
    const run = retry ? () => owner.controller.send(retry) : row?.reviewing ? mutate.order : mutate.review
    approve.textContent = retry ? confirming ? '결과 확인' : '다시 조회' : row?.reviewing ? '주문 확정' : '주문 검토'
    bind(approve, run, run === mutate.order)
  })
}
start().catch((e) => stop(e?.code))
