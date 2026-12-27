// Each renderer has just view and send. Use the offer from the frame that
// was rendered, including when other renderers are about to commit.
import { createElement } from 'react'
import { h } from 'vue'
import { reactScreen } from '../../adapters/screen/react.mjs'
import { vueScreen } from '../../adapters/screen/vue.mjs'
import { domScreen } from '../../adapters/screen/dom.mjs'

function fields(view, send, sku) {
  const poll = view.rows[0]
  const work = poll?.works.find((w) => w.sku === sku)
  if (!work) return
  const selected = poll.choice === sku
  const mine = poll.works.find((w) => w.sku === poll.choice)?.title ?? '없음'
  const action = view.actions.find((a) => a.action === 'gallery.cast')
  return {
    work,
    selected,
    submit: action && !selected ? () => send(action, { sku }) : undefined,
    label: selected ? '✓ 내 선택' : '투표하기',
    summary: '총 ' + poll.total + '명 · 내 선택 ' + mine,
  }
}
function card(make, view, send, sku) {
  const x = fields(view, send, sku)
  if (!x) return make('p', null, '집계 대기')
  const { work } = x
  return make(
    'div',
    { className: 'ballot' },
    make('div', { className: 'art', role: 'img', 'aria-label': work.title }),
    make(
      'div',
      { className: 'details' },
      make('div', { className: 'choice' }, make('h3', null, work.title), make('b', null, work.votes + '표')),
      make('progress', { max: 100, value: work.percent, 'aria-label': work.title + ' 득표율' }),
      make(
        'button',
        {
          type: 'button',
          'aria-label': work.title + ' ' + x.label,
          'aria-pressed': String(x.selected),
          disabled: !x.submit,
          onClick: x.submit,
        },
        x.label,
      ),
      make('p', null, x.summary),
    ),
  )
}

export const react = reactScreen(({ view, send }) => card(createElement, view, send, 'blue'))
export const vue = vueScreen((send) => (view) => card(h, view, send, 'coast'))

export const dom = domScreen((main, send) => {
  const ballot = document.createElement('div')
  ballot.className = 'ballot'
  ballot.innerHTML =
    '<div class="art" role="img"></div><div class="details"><div class="choice"><h3></h3><b></b></div><progress max="100"></progress><button type="button"></button><p></p></div>'
  const find = (q) => ballot.querySelector(q)
  const btn = find('button'),
    bar = find('progress')
  return (view) => {
    const x = fields(view, send, 'sun')
    if (!x) {
      btn.onclick = null
      main.textContent = '집계 대기'
      return
    }
    if (!main.contains(ballot)) main.replaceChildren(ballot)
    const { work } = x
    find('.art').setAttribute('aria-label', work.title)
    find('h3').textContent = work.title
    find('b').textContent = work.votes + '표'
    bar.value = work.percent
    bar.setAttribute('aria-label', work.title + ' 득표율')
    btn.textContent = x.label
    btn.disabled = !x.submit
    btn.setAttribute('aria-label', work.title + ' ' + x.label)
    btn.setAttribute('aria-pressed', String(x.selected))
    btn.onclick = x.submit ?? null
    find('p').textContent = x.summary
  }
})
