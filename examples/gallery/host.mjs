import { guidance } from '#kkwari-interface'
import { h, ref } from 'vue'
import { vueScreen } from '../../adapters/screen/vue.mjs'
import { start, clockText, clockIcon } from './shell.mjs'

function workRow(work) {
  return h('article', { 'data-sku': work.sku, key: work.sku }, [
    h('div', { class: 'art art-' + work.sku, role: 'img', 'aria-label': work.title }),
    h('div', { class: 'details' }, [
      h('div', { class: 'line' }, [h('h2', work.title), h('span', work.votes + '표')]),
      h('div', { class: 'measure' }, [
        h('progress', { max: 100, value: work.percent, 'aria-label': work.title + ' 득표율' }),
        h('span', work.percent + '%'),
      ]),
    ]),
  ])
}
start(
  vueScreen((send) => {
    const seconds = ref('180')
    return (v) => {
      const p = v.rows[0]
      const offer = (verb) => v.actions.find((a) => a.action === 'gallery.' + verb)
      const timer = offer('timer'),
        finish = offer('finish'),
        next = offer('next')
      const retry = guidance(v).retry
      if (!p)
        return h('div', { class: 'wait' }, [
          v.code === 'RECONNECTING' ? '최신 집계를 다시 받고 있습니다.' : '집계를 표시할 수 없습니다.',
          retry && h('button', { onClick: () => send(retry) }, '다시 확인'),
        ])
      const actions = [
        h('div', { class: 'host-status' }, [
          h('span', { innerHTML: clockIcon }),
          h('strong', !p.open ? '투표 마감' : p.timed ? clockText(p.remaining) : '시간 제한 없음'),
        ]),
        p.open && !p.timed
          ? h(
              'form',
              {
                onSubmit: (event) => {
                  event.preventDefault()
                  if (timer) send(timer, new FormData(event.currentTarget))
                },
              },
              [
                h(
                  'select',
                  {
                    'aria-label': '투표 시간',
                    name: 'seconds',
                    value: seconds.value,
                    onChange: (event) => (seconds.value = event.currentTarget.value),
                    disabled: !timer,
                  },
                  [
                    ['5', '5초'],
                    ['15', '15초'],
                    ['60', '1분'],
                    ['180', '3분'],
                    ['300', '5분'],
                    ['600', '10분'],
                  ].map(([value, name]) => h('option', { value }, name)),
                ),
                h('button', { class: 'primary', type: 'submit', disabled: !timer }, '타이머 시작'),
              ],
            )
          : null,
        p.open
          ? h('button', { type: 'button', disabled: !finish, onClick: () => send(finish) }, '지금 마감')
          : h(
              'button',
              { type: 'button', class: 'primary', disabled: !next, onClick: () => send(next) },
              '다음 회차 열기',
            ),
        retry ? h('button', { class: 'retry', onClick: () => send(retry) }, '처리 결과 확인') : null,
      ]
      return [
        h('section', { class: 'heading' }, [
          h('div', [
            h('h1', '투표 진행실'),
            h(
              'p',
              p.open
                ? '시간을 정하거나 현재 집계로 투표를 마감하세요.'
                : '결과는 다음 회차를 열 때까지 전광판에 표시됩니다.',
            ),
          ]),
        ]),
        h('div', { class: 'host-grid' }, [
          h('div', { class: 'ranking' }, p.works.map(workRow)),
          h('section', { class: 'controls', 'aria-label': '진행 제어' }, actions),
        ]),
      ]
    }
  }),
)
