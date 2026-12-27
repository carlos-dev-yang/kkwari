// @ts-check
// Vue observes one vector. Each task keeps the exact frame and controls
// that were shown, even if another task publishes before the click.
import { createApp, h, onScopeDispose, ref } from 'vue'
import { guidance } from './browser.mjs'
import { readers } from './readers.mts'
import { useKkwari } from '../adapters/vue.mjs'

const format = new Intl.NumberFormat('ko-KR')
/** @param {number} value */
const won = (value) => format.format(value) + '원'

/** @typedef {() => Promise<import('./browser.mjs').Receipt>} Command */
/** @param {{main: HTMLElement, controller: import('./room-tasks.mts').RoomController}} args */
export function mount({ main, controller }) {
  const room = readers(controller)
  const app = createApp({
    setup() {
      const state = useKkwari(room.view)
      const note = ref('')
      let attempt = 0
      onScopeDispose(() => {
        attempt++
      })

      /** @param {Command} run @param {string} success */
      async function submit(run, success) {
        const id = ++attempt
        note.value = ''
        try {
          // Only this submission can confirm success. Recovery controls and
          // current prices always come from the observed frame.
          const receipt = await run()
          if (id !== attempt) return
          if (!receipt.code) note.value = success
          if (success && receipt.code === 'STALE_RESOURCE')
            note.value = '장바구니가 변경되었습니다. 최신 내용을 다시 확인해 주세요.'
        } catch (error) {
          if (id !== attempt) return
          note.value = error instanceof Error && 'code' in error && error.code === 'RESULT_UNKNOWN'
            ? '저장 여부가 확인되지 않았습니다. 주문이나 글을 다시 보내기 전에 결과를 확인해 주세요.'
            : '상태가 바뀌었습니다. 다시 확인해 주세요.'
        }
      }

      /** @param {string} label @param {Command | undefined} run */
      function button(label, run, style = 'secondary', success = '') {
        return h('button', {
          type: 'button', class: style, disabled: !run,
          onClick: run ? () => submit(run, success) : null,
        }, label)
      }

      /** @param {import('./browser.mjs').View | undefined} view @param {string} name */
      function problem(view, name) {
        if (!view?.code || view.busy) return null
        const { confirming, retry } = guidance(view)
        return h('div', { class: 'summary-warning', role: 'status' }, [
          h('span', confirming
            ? name + ' · 저장 여부가 확인되지 않았습니다.'
            : name + ' · 최신 값을 확인하지 못했습니다.'),
          retry ? button(name + (confirming ? ' 결과 확인' : ' 다시 조회'), () => controller.send(retry)) : null,
        ])
      }

      return () => {
        const { shop, live, feed } = state.value ?? {}
        const cart = shop?.row
        const report = live?.row
        const post = feed?.row?.posts[0]
        return [
          h('div', [
            h('span', '장바구니'),
            cart
              ? h('strong', { 'data-cart': cart.totalKrw, 'data-shipping': cart.shippingKrw }, won(cart.totalKrw))
              : h('p', '확인 중'),
            cart ? h('span', '배송비 ' + (!cart.units ? '—' : cart.shippingKrw ? won(cart.shippingKrw) : '무료')) : null,
            cart?.reviewing ? null : button('금액 검토', shop?.mutate.review),
          ]),
          h('div', [
            h('span', report?.paused ? '주문 금액 · 일시정지' : '주문 금액'),
            report ? h('strong', won(report.revenueKrw)) : h('p', '확인 중'),
          ]),
          h('div', [
            h('span', feed?.row?.popular ? '인기 게시글' : '최근 게시글'),
            h('p', { 'data-excerpt': '' }, post?.body ?? '표시할 글이 없습니다'),
          ]),
          button(report?.paused ? '집계 재개' : '집계 정지', live?.mutate.pause ?? live?.mutate.resume),
          cart?.reviewing && shop
            ? h('div', { class: 'summary-warning', role: 'group', 'aria-label': '주문 확인' }, [
                h('div', cart.products.filter((p) => p.quantity > 0).map((p) =>
                  h('div', { key: p.sku }, p.title + ' × ' + p.quantity + '장'),
                )),
                h('div', [
                  h('div', '상품 금액 ' + won(cart.subtotalKrw)),
                  h('div', '기본 ' + won(cart.baseShippingKrw) + ' · ' + won(cart.freeShippingFromKrw) + ' 이상 무료'),
                  h('strong', '합계 ' + won(cart.totalKrw)),
                ]),
                shop.mutate.back && !shop.mutate.order
                  ? h('span', { role: 'status' }, '최신 금액을 확인하고 있습니다.')
                  : null,
                button('수량 수정', shop.mutate.back),
                button('주문 확정', shop.mutate.order, 'primary', '주문을 접수했습니다.'),
              ])
            : null,
          cart?.reviewInvalidatedAt && !shop?.busy && !shop?.code
            ? h('p', { role: 'status' }, '장바구니가 바뀌었습니다. 새 금액을 다시 검토해 주세요.')
            : null,
          problem(shop, '스토어'),
          problem(live, '라이브'),
          problem(feed, '피드'),
          note.value ? h('p', { role: 'status' }, note.value) : null,
        ]
      }
    },
  })
  app.mount(main)
  return () => app.unmount()
}
