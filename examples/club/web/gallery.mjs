import { art, bind, bindForm, button, count, el, test } from './ui.mjs'

function candidate(sku) {
  const title = el('h3')
  const votes = test(el('small'), 'votes-' + sku)
  const bar = el('progress')
  bar.max = 100
  const percent = el('b')
  const cast = button('cast-' + sku, 'secondary', '투표')
  const root = el('li', 'candidate', art(sku), el('div', 'standing',
    el('div', 'byline', title, votes), el('div', 'measure', bar, percent)))
  return {
    root,
    draw(work, { row, actions, run, busy }) {
      const lead = work.leader ? row.leaders > 1 ? '공동 1위' : '1위' : ''
      const selected = row.choice === sku
      title.textContent = work.title
      votes.textContent = [count(work.votes) + '표', lead, selected && !row.open ? '내 선택' : ''].filter(Boolean).join(' · ')
      bar.ariaLabel = work.title + ' 득표율'
      bar.value = work.percent
      percent.textContent = work.percent + '%'
      if (actions.cast) {
        if (!root.contains(cast)) root.append(cast)
        cast.textContent = selected ? '내 선택' : '투표'
        cast.ariaLabel = work.title + (selected ? ' 투표 · 내 선택' : ' 투표')
        cast.setAttribute('aria-pressed', String(selected))
        bind(cast, work.canCast && run(actions.cast, { sku }))
      } else {
        bind(cast, null)
        if (!busy) cast.remove()
      }
    },
  }
}

export function gallery(body) {
  const round = test(el('span'), 'vote-round')
  const total = test(el('span'), 'vote-total')
  const state = test(el('strong', 'vote-state'), 'vote-state')
  const list = el('ul', 'candidates')
  const rows = new Map()
  const tools = el('div', 'poll-tools')
  const seconds = test(el('input'), 'timer-seconds')
  seconds.type = 'text'
  seconds.inputMode = 'numeric'
  seconds.name = 'seconds'
  seconds.value = '60'
  seconds.ariaLabel = '마감까지 남은 초'
  const timer = test(el('button', 'primary', '타이머 시작'), 'timer')
  timer.type = 'submit'
  const form = el('form', 'timer', seconds, '초', timer)
  form.method = 'post'
  const finish = button('finish', 'secondary', '즉시 마감')
  const next = button('next', 'primary', '다음 회차')
  body.append(el('div', 'heading', el('h2', '', '작품 투표'), el('div', 'round', round, total, state)), list, tools)
  return view => {
    const { row, actions, busy, run } = view
    round.textContent = row.round + '회'
    total.textContent = count(row.total) + '명'
    state.textContent = !row.open ? '마감' : row.timed ? row.remaining + '초 남음' : '진행 중'
    for (const [sku, entry] of rows) {
      if (row.works.some(work => work.sku === sku)) continue
      entry.root.remove()
      rows.delete(sku)
    }
    row.works.forEach((work, index) => {
      if (!rows.has(work.sku)) rows.set(work.sku, candidate(work.sku))
      const entry = rows.get(work.sku)
      entry.draw(work, view)
      if (list.children[index] !== entry.root) list.insertBefore(entry.root, list.children[index] ?? null)
    })
    bindForm(form, timer, run(actions.timer, () => new FormData(form)))
    bind(finish, run(actions.finish))
    bind(next, run(actions.next))
    // A transient busy frame must not discard a focused timer or a typed value.
    if (busy) return
    seconds.disabled = !actions.timer
    // Keep previously mounted controls inside the panel so teardown also
    // scrubs the timer if the poll closed or its reply was lost.
    for (const [node, action] of [[form, actions.timer], [finish, actions.finish], [next, actions.next]]) {
      node.hidden = !action
      if (action && !tools.contains(node)) tools.append(node)
    }
    tools.hidden = form.hidden && finish.hidden && next.hidden
  }
}
