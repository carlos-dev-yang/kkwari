import { h } from 'vue'
import { vueScreen } from '../../adapters/screen/vue.mjs'
import { titleFor, caption } from './shell.mjs'
import { ballot, label } from './ballot.mjs'

export const mount = vueScreen((send) => (current) => {
  const { poll: p, cast, retry, status } = ballot(current)
  const refresh = retry && h('button', { class: 'retry', onClick: () => send(retry) }, '처리 결과 확인')
  if (!p) return h('p', { class: 'wait' }, [status, refresh])
  return [
    h('section', { class: 'heading' }, [
      h('div', [h('h1', titleFor(p)), h('p', caption(p))]),
      h('strong', { class: 'clock' }, status),
    ]),
    h(
      'div',
      { class: 'vote-list' },
      p.works.map((w) => {
        const selected = p.choice === w.sku
        return h('article', { key: w.sku, 'data-sku': w.sku, 'aria-labelledby': 'row-' + w.sku }, [
          h('div', { class: 'art art-' + w.sku, 'aria-hidden': 'true' }),
          h('div', { class: 'meter' }, [
            h('div', { class: 'line' }, [
              h('h2', { id: 'row-' + w.sku }, w.title),
              h('span', w.votes + '표'),
            ]),
            h('progress', { max: 100, value: w.percent, 'aria-label': w.title + ' 득표율' }),
          ]),
          h('strong', { class: 'share' }, w.percent + '%'),
          p.open
            ? h(
                'button',
                {
                  type: 'button',
                  class: 'select' + (selected ? ' primary' : ''),
                  'aria-pressed': selected,
                  disabled: !cast || selected,
                  onClick: () => send(cast, { sku: w.sku }),
                },
                selected ? '내 선택' : '투표하기',
              )
            : h('span', { class: 'outcome' }, label(p, w)),
        ])
      }),
    ),
    refresh,
  ]
})
