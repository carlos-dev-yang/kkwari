// @ts-check
import { startKkwari, readers } from './kkwari.js'

const panel = document.createElement('main')
const toggle = document.createElement('button')
const values = document.createElement('output')
const won = new Intl.NumberFormat('ko-KR')
document.body.replaceChildren(panel)

/** @type {(() => void) | undefined} */
let stop
function detach() {
  stop?.()
  stop = undefined
  values.value = ''
  toggle.textContent = '요약 붙이기'
}
function end() {
  detach()
  toggle.onclick = null
  panel.replaceChildren('연결이 종료되었습니다.')
}

try {
  const app = await startKkwari('room', {
    observe(event) {
      if (event.type === 'terminal') end()
    },
  })
  const { view } = readers(app.controller)
  function attach() {
    toggle.textContent = '요약 떼기'
    stop = view.watch((frame) => {
      const cart = frame?.shop?.row?.totalKrw
      const sales = frame?.live?.row?.revenueKrw
      values.value = cart === undefined || sales === undefined
        ? ''
        : '장바구니 ' + won.format(cart) + '원 · 매출 ' + won.format(sales) + '원'
    })
  }
  toggle.onclick = () => stop ? detach() : attach()
  panel.replaceChildren(toggle, values)
  attach()
} catch {
  end()
}
