// Installed next to the original UI entries in a temporary copy only.
import { createRoot } from 'react-dom/client'
import { createApp, h } from 'vue'
import { useRelay as reactView } from '../../adapters/react.mjs'
import { useRelay as vueView } from '../../adapters/vue.mjs'
import { openBrowserView } from '../../adapters/view-events.mjs'
import { mount as reactFacts } from '../readers/ReactFacts.jsx'
import { mount as vueFacts } from '../readers/VueFacts.mjs'

// This keyboard deliberately covers a subset of actions. It carries no
// prices, thresholds, workflow state, retries, ownership or sequence numbers.
function choices(view) {
  const row = view.rows[0]
  if (!row || view.busy) return []
  const items = []
  for (const offer of view.actions) {
    const add = (label, input = {}) => items.push({ label, input, offer })
    switch (offer.action) {
      case 'market.adjust':
        for (const p of row.products) if (p.canAdd) add(p.title + ' 담기', { sku: p.sku, direction: 'add' })
        break
      case 'market.review':
        add('주문 검토')
        break
      case 'market.back':
        add('수량 수정')
        break
      case 'market.order':
        add('주문 확정')
        break
      case 'market.cancel':
        for (const order of row.orders)
          if (order.canCancel) add(order.orderNumber + ' 취소', { orderNumber: order.orderNumber })
        break
      case 'pulse.pause':
        add('일시정지')
        break
      case 'pulse.resume':
        add('실시간 재개')
        break
      case 'pulse.read':
        for (const minutes of [1, 5, 15]) add(minutes + '분', { minutes })
        break
      case 'social.publish':
        add('예시 글 게시', { body: '블루 가든을 골랐어요.', sku: 'blue' })
        break
      case 'social.sort':
        add('인기순', { popular: true })
        add('최신순', { popular: false })
        break
      case 'market.status':
      case 'social.status':
        add('처리 결과 확인')
        break
      case 'market.read':
      case 'social.read':
        add('다시 조회')
        break
    }
  }
  return items
}

function reactActions(node, store, run) {
  function Controls() {
    const view = reactView(store)
    return choices(view).map((c) => (
      <button type="button" key={c.label} data-command={c.offer.action} onClick={() => run(c)}>
        {c.label}
      </button>
    ))
  }
  const root = createRoot(node)
  root.render(<Controls />)
  return () => root.unmount()
}
function vueActions(node, store, run) {
  const app = createApp({
    setup() {
      const view = vueView(store)
      return () =>
        choices(view.value).map((c) =>
          h(
            'button',
            { type: 'button', key: c.label, 'data-command': c.offer.action, onClick: () => run(c) },
            c.label,
          ),
        )
    },
  })
  app.mount(node)
  return () => app.unmount()
}

const root = document.querySelector('#app')
const { screen, actor } = root.dataset
const pages = { shop: '스토어', live: '라이브', feed: '피드' }
async function present() {
  const { controller, close } = await openBrowserView({ base: '/' + screen })
  root.innerHTML = `<header><a href="/shop" class="brand"><img src="/layers.svg" width="36" height="34" alt="">Folio</a>
 <nav aria-label="작업"></nav><b></b></header>
 <main><div class="head"><h1></h1><div class="switch" role="group" aria-label="렌더러"><button>Vue</button><button>React</button></div></div>
 <p class="hint"></p><fieldset><legend>가능한 동작</legend><div class="commands"></div></fieldset>
 <p role="status"></p><section aria-label="작업 결과"></section></main>`
  const find = (selector) => root.querySelector(selector)
  find('b').textContent = JSON.parse(root.dataset.accounts).find((person) => person.name === actor).label
  find('h1').textContent = pages[screen]
  for (const [key, name] of Object.entries(pages)) {
    const link = document.createElement('a')
    link.href = '/' + key
    link.textContent = name
    if (key === screen) link.setAttribute('aria-current', 'page')
    find('nav').append(link)
  }
  find('.hint').textContent =
    screen === 'feed'
      ? '예시 글은 “블루 가든을 골랐어요.”입니다.'
      : screen === 'shop'
        ? '같은 장바구니에서 표시 방식을 바꿀 수 있습니다. 실제 결제는 없습니다.'
        : '표시 방식을 바꿔도 같은 지표를 구독합니다.'
  const status = find('[role=status]')
  const main = find('main')
  const fieldset = find('fieldset')
  let sending = false,
    dispose
  function refresh() {
    const view = controller.getSnapshot()
    main.dataset.sequence = view.rows[0]?.sequence ?? ''
    main.dataset.revision = view.revision
    main.dataset.engineBusy = String(view.busy)
    main.setAttribute('aria-busy', String(sending || view.busy))
    fieldset.disabled = sending || view.busy || !view.revision
    if (!view.revision) status.textContent = '연결 종료 · 페이지를 새로 열어 주세요.'
  }
  const detach = controller.subscribe(refresh)
  refresh()
  async function send({ offer, input, label }) {
    if (sending) return
    sending = true
    refresh()
    status.textContent = label + ' · 처리 중'
    try {
      const result = await controller.send(offer, input)
      status.textContent = label + ' · ' + (result.code ?? '완료')
    } catch (e) {
      status.textContent = e.code ?? '연결 오류'
    } finally {
      sending = false
      refresh()
    }
  }
  const variants = { Vue: [vueActions, vueFacts], React: [reactActions, reactFacts] }
  const buttons = root.querySelectorAll('.switch button')
  function show(name) {
    if (main.dataset.renderer === name) return
    dispose?.()
    const [commands, values] = variants[name]
    const stop = commands(find('.commands'), controller, send)
    const hide = values(find('section'), controller)
    dispose = () => {
      stop()
      hide()
    }
    main.dataset.renderer = name
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.textContent === name))
  }
  for (const button of buttons) button.onclick = () => show(button.textContent)
  show('Vue')
  window.addEventListener(
    'pagehide',
    () => {
      dispose()
      detach()
      close()
    },
    { once: true },
  )
}
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload()
})
present().catch(() => {
  root.textContent = '연결을 열 수 없습니다. 서버 상태를 확인해 주세요.'
})
