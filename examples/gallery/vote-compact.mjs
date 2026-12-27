import { domScreen } from '../../adapters/screen/dom.mjs'
// Plain DOM. Reuse the controls on every tick so keyboard focus survives.
import { titleFor, caption } from './shell.mjs'
import { ballot, label } from './ballot.mjs'

export const mount = domScreen((main, send) => {
  const add = (el, tag, cls) => {
    const n = document.createElement(tag)
    if (cls) n.className = cls
    el.append(n)
    return n
  }
  const section = add(main, 'section', 'compact')
  const status = add(section, 'strong', 'compact-time')
  const title = add(section, 'h1')
  const note = add(section, 'p')
  const items = add(section, 'div', 'ballots')
  const refresh = add(section, 'button', 'retry')
  refresh.textContent = '처리 결과 확인'
  function create(sku) {
    const item = add(items, 'article')
    item.dataset.sku = sku
    const description = add(item, 'div')
    const name = add(description, 'h2')
    name.id = 'name-' + sku
    item.setAttribute('aria-labelledby', name.id)
    const count = add(description, 'p')
    const button = add(item, 'button', 'select')
    const outcome = add(item, 'span', 'outcome')
    return ({ poll, cast }, work) => {
      const selected = poll.choice === work.sku
      name.textContent = work.title
      count.textContent = work.votes + '표 · ' + work.percent + '%'
      button.disabled = !cast || selected
      button.hidden = !poll.open
      button.classList.toggle('primary', selected)
      button.setAttribute('aria-pressed', String(selected))
      button.textContent = selected ? '내 선택' : '투표하기'
      button.onclick = cast ? () => send(cast, { sku: work.sku }) : null
      outcome.textContent = poll.open ? '' : label(poll, work)
      outcome.hidden = poll.open
    }
  }
  let keys, render
  return (view) => {
    const data = ballot(view)
    const { poll, retry } = data
    status.textContent = poll ? data.status : ''
    title.textContent = poll ? titleFor(poll) : data.status
    note.textContent = poll ? caption(poll) : ''
    refresh.hidden = !retry
    refresh.onclick = retry ? () => send(retry) : null
    const works = poll?.works ?? []
    const next = JSON.stringify(works.map((w) => w.sku))
    if (keys !== next) {
      keys = next
      items.replaceChildren()
      render = works.map((w) => create(w.sku))
    }
    works.forEach((w, i) => render[i](data, w))
  }
})
