import { domScreen } from '../../adapters/screen/dom.mjs'
// A plain DOM subscriber. No framework, timer, transport or mutable copy of
// the poll. The host and Rust decide when a winner exists, including ties.
import { start, clockText, caption } from './shell.mjs'

const el = (tag, text, cls) => {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  if (cls) node.className = cls
  return node
}
function result(work) {
  const item = el('article')
  item.dataset.sku = work.sku
  const line = el('div', undefined, 'line')
  line.append(el('h2', work.title), el('span', work.votes + '표'), el('strong', work.percent + '%'))
  const bar = el('progress')
  bar.max = 100
  bar.value = work.percent
  bar.setAttribute('aria-label', work.title + ' 득표율')
  item.append(line, bar)
  return item
}
function image(work) {
  const photo = el('div', undefined, 'art art-' + work.sku)
  photo.setAttribute('role', 'img')
  photo.setAttribute('aria-label', work.title)
  return photo
}
start(
  domScreen((main) => (view) => {
    const p = view.rows[0]
    if (!p)
      return main.replaceChildren(
        el(
          'p',
          view.code === 'RECONNECTING' ? '최신 집계를 다시 받고 있습니다.' : '집계를 표시할 수 없습니다.',
          'wait',
        ),
      )
    const heading = el('section', undefined, 'heading')
    heading.append(el('h1', p.open ? '실시간 집계' : '투표 결과'))
    if (p.open) heading.append(el('strong', p.timed ? clockText(p.remaining) : '투표 진행 중', 'clock'))
    const grid = el('div', undefined, 'wall-grid')
    const winners = p.works.filter((work) => work.leader)
    const feature = el('div', undefined, winners.length === 1 ? 'hero' : 'collection')
    if (winners.length === 1) {
      feature.append(image(winners[0]), el('strong', winners[0].title))
    } else {
      const selected = winners.length ? winners : p.works
      const gallery = el('div', undefined, 'montage')
      for (const work of selected) gallery.append(image(work))
      feature.append(
        gallery,
        el(
          'strong',
          p.open
            ? '다음 전시의 대표작은?'
            : winners.length
              ? '공동 1위 · ' + winners.map((w) => w.title).join(', ')
              : caption(p),
        ),
      )
    }
    const breakdown = el('div', undefined, 'breakdown')
    breakdown.append(...p.works.map(result))
    grid.append(feature, breakdown)
    main.replaceChildren(heading, grid)
  }),
)
