import { art, button, el, icon, stamp, swap, test, won } from './ui.mjs'

const stages = { ordered: '주문 접수', printing: '인쇄 중', shipped: '발송 완료', cancelled: '취소 완료' }

function orders({ row, actions, confirm }, go) {
  const shop = button('shop-link', 'text', '스토어', () => go('market'))
  shop.append(icon('open'))
  const list = el('div', 'orders-list', el('div', 'heading', el('h2', '', '주문 내역'), shop))
  if (row.reviewing) list.append(button('review-link', 'text', '검토 중인 장바구니로 돌아가기', () => go('market')))
  if (!row.orders.length) list.append(el('p', 'empty', '아직 주문한 프린트가 없습니다.'))
  for (const sale of row.orders) {
    const id = sale.orderNumber
    const item = test(el('article', 'sale',
      el('div', '', el('h3', '', id), el('small', '', stamp(sale.placedAt))),
      el('div', '', el('strong', '', sale.items), el('p', 'quiet', sale.quantity + '장')),
      el('b', '', won(sale.amountKrw)), el('span', 'stage', stages[sale.stage])), 'order-' + id)
    if (sale.canCancel) item.append(button('cancel-' + id, 'secondary', '주문 취소',
      confirm(actions.cancel, { orderNumber: id }, 'cancel-confirm', id + ' 주문을 취소할까요?', '취소 확정')))
    list.append(item)
  }
  return list
}

function shelf({ row, actions, run }, home, go) {
  const title = el('div', 'heading', el('h2', '', '프린트 숍'))
  if (home) {
    const all = button('shop-link', 'text', '전체 보기', () => go('market'))
    all.append(icon('open'))
    title.append(all)
  }
  const products = el('ul', 'products')
  for (const product of home ? row.products.slice(0, 3) : row.products) {
    const { sku, title, unitKrw, canAdd } = product
    const add = button('add-' + sku, 'circle', title + ' 담기',
      canAdd && run(actions.adjust, { sku, direction: 'add' }), 'add')
    const details = el('div', '', el('h3', '', title), el('p', '', won(unitKrw)))
    if (!home) details.append(el('small', '', '남은 수량 ' + product.available + '장'))
    products.append(el('li', '', art(sku), el('div', 'product-info', details, add)))
  }
  return el('div', 'shelf', title, products)
}

function cart({ row, actions, busy, run, confirm }, go) {
  const heading = el('div', 'heading', el('h2', '', row.reviewing ? '주문 검토' : '장바구니'),
    test(el('span', 'units', row.units + '장'), 'cart-units'))
  const sheet = el('div', 'cart', heading)
  if (row.reviewInvalidatedAt) {
    sheet.append(el('p', 'caution', '장바구니가 바뀌었습니다. 새 금액을 다시 검토하세요.'))
  }
  if (row.shortage) sheet.append(el('p', 'caution', '재고가 부족한 작품의 수량을 조정하세요.'))
  if (!row.units) {
    const empty = el('div', 'empty')
    if (row.outcome === 'order') {
      empty.append(icon('check'), el('strong', '', row.subject + ' 주문을 접수했습니다.'),
        button('orders-link', 'text', '주문 내역 보기', () => go('orders')))
    } else {
      empty.append(icon('bag'), el('strong', '', '마음에 드는 프린트를 담아 보세요.'),
        el('small', '', won(row.freeShippingFromKrw) + ' 이상 무료 배송'))
    }
    sheet.append(empty)
  }
  for (const product of row.products.filter(item => item.quantity)) {
    const { sku, quantity, title, canAdd, canDecrease, lineKrw } = product
    const info = el('div', 'line-title', el('h3', '', title), el('span', '', won(lineKrw)))
    if (product.shortage) info.append(el('small', 'caution', '재고 부족'))
    const line = el('div', 'cart-line', art(sku), info)
    if (row.reviewing) line.append(el('span', '', quantity + '장'))
    else {
      const adjust = direction => run(actions.adjust, { sku, direction })
      line.append(el('div', 'stepper',
        button('cart-less-' + sku, '', title + ' 한 장 줄이기', canDecrease && adjust('less'), 'less'),
        el('strong', '', quantity),
        button('cart-add-' + sku, '', title + ' 한 장 추가', canAdd && adjust('add'), 'add')),
      button('cart-remove-' + sku, 'plain', title + ' 빼기', canDecrease && adjust('remove'), 'remove'))
    }
    sheet.append(line)
  }
  const totals = el('dl', 'totals')
  if (row.units) {
    totals.append(el('dt', '', '상품 소계'), el('dd', '', won(row.subtotalKrw)),
      el('dt', '', '배송비'), el('dd', '', won(row.shippingKrw)))
  }
  totals.append(el('dt', 'sum', '총 결제 금액'), test(el('dd', 'sum', won(row.totalKrw)), 'cart-total'))
  sheet.append(totals)
  if (row.reviewing) {
    sheet.append(el('p', 'quiet', '체험용 주문으로 실제 결제는 없습니다.'),
      el('div', 'pair', button('back', 'secondary', '돌아가기', run(actions.back)),
        button('order', 'primary', busy ? '확인 중' : '주문 확정', run(actions.order))))
  } else {
    const pair = el('div', 'pair')
    if (row.units) pair.append(button('cart-clear', 'text', '비우기',
      confirm(actions.clear, {}, 'cart-clear-confirm', '장바구니를 비울까요?', '모두 비우기')))
    pair.append(button('review', 'primary', busy ? '확인 중' : '주문 검토', run(actions.review)))
    sheet.append(pair)
  }
  return sheet
}

export function market(body, { home, page, go }) {
  return view => {
    if (page === 'orders') swap(body, orders(view, go))
    else swap(body, shelf(view, home, go), el('div', 'cart-rail', cart(view, go)))
  }
}
