import { art, bind, button, count, el, icon, stamp, svg, test, won } from './ui.mjs'

const metrics = [
  ['요청', 'requests', 'requestCount', '건'], ['주문', 'orders', 'orderCount', '건'],
  ['매출', 'amountKrw', 'revenueKrw', '원'], ['반응', 'interactions', 'actionCount', '건'],
]
const time = new Intl.DateTimeFormat('en-GB', { timeStyle: 'medium', hour12: false })
const clock = seconds => time.format(seconds * 1000)
const compact = new Intl.NumberFormat('ko-KR', { notation: 'compact', maximumFractionDigits: 1 })

// The chart scales the supplied series. Totals and sampling intervals come from Rust.
function series(points, [title, key, , unit]) {
  const graph = el('div', 'plot')
  if (!points.length) return el('p', 'empty', '아직 기록된 활동이 없습니다.')
  const peak = Math.max(...points.map(item => item[key]))
  const step = Math.max(1, Math.ceil(peak / 4))
  const line = svg('svg', { viewBox: '0 0 800 160', preserveAspectRatio: 'none', 'aria-hidden': true })
  const x = index => points.length === 1 ? 400 : 800 * index / (points.length - 1)
  const y = value => 160 - (value / step) * 40
  const grid = el('div', 'scale')
  for (const n of [4, 3, 2, 1, 0]) {
    grid.append(el('span', '', compact.format(n * step)))
    line.append(svg('path', { d: 'M0 ' + y(n * step) + 'h800', class: 'grid' }))
  }
  const times = el('div', 'times')
  for (const index of new Set([0, Math.floor(points.length / 2), points.length - 1])) {
    times.append(el('span', '', clock(points[index].at)))
  }
  const coordinates = points.map((item, index) => x(index) + ',' + y(item[key])).join(' ')
  line.append(svg('polyline', { points: coordinates, class: 'trend' }))
  const last = points.at(-1)
  line.append(svg('circle', { cx: x(points.length - 1), cy: y(last[key]), r: 3.6 }))
  graph.setAttribute('role', 'img')
  graph.ariaLabel = title + ' 추이, ' + clock(last.at) + ' 기준 ' + count(last[key]) + unit
  graph.append(grid, line, times)
  return graph
}

function details(row, [title, key, , unit]) {
  const breakdown = el('div', 'breakdown')
  const goods = el('div', '', el('h3', '', '작품별 판매'))
  for (const item of row.sales) goods.append(el('div', 'performance', art(item.sku),
    el('strong', '', item.title), el('span', '', item.sold + '장'), el('b', '', won(item.salesKrw))))
  const activity = el('div', '', el('h3', '', '최근 활동'))
  if (!row.recent.length) activity.append(el('p', 'quiet', '아직 활동이 없습니다.'))
  for (const item of row.recent) activity.append(el('div', 'event', el('small', '', stamp(item.at)), item.detail))
  breakdown.append(goods, activity)
  const table = el('table', '', el('thead', '', el('tr', '', el('th', '', '관측 시각'), el('th', '', title))))
  const body = el('tbody')
  for (const point of row.points) body.append(el('tr', '',
    el('td', '', clock(point.at)), el('td', '', count(point[key]) + unit)))
  table.append(body)
  return [table, breakdown]
}

export function pulse(body, { home }) {
  let metric = 0, latest
  const indicator = el('span', 'indicator')
  const ranges = [1, 5, 15].map(minutes => button('range-' + minutes, '', minutes + '분'))
  const motion = button('pause', 'circle', '일시정지', null, 'pause')
  const graph = test(el('div', 'graph'), 'chart')
  const measures = metrics.map(([title, key]) => {
    const item = button('metric-' + key, 'metric', title, () => {
      metric = measures.indexOf(item)
      plot()
    })
    const id = key === 'amountKrw' ? 'revenue' : key
    item.append(test(el('strong'), 'pulse-' + id))
    return item
  })
  const table = el('details', 'samples', el('summary', '', '관측값 표로 보기'))
  const extra = el('div')
  function plot() {
    measures.forEach((item, index) => item.setAttribute('aria-pressed', String(index === metric)))
    graph.replaceChildren(series(latest.points, metrics[metric]))
    if (!home) {
      const [rows, panels] = details(latest, metrics[metric])
      table.querySelector('table')?.remove()
      table.append(rows)
      extra.replaceChildren(panels)
    }
  }
  body.append(el('div', 'heading',
    el('h2', '', '실시간 활동', indicator), el('div', 'chart-tools', el('div', 'toggle', ...ranges), motion)),
  el('div', 'metrics', ...measures), graph)
  if (!home) body.append(table, extra)
  return ({ row, actions, run, code }) => {
    latest = row
    indicator.classList.toggle('idle', row.paused || Boolean(code))
    indicator.textContent = row.paused ? '정지' : ''
    indicator.title = '집계 시각 ' + clock(row.asOf)
    ranges.forEach((item, index) => {
      const minutes = [1, 5, 15][index]
      item.setAttribute('aria-pressed', String(minutes === row.minutes))
      bind(item, run(actions.read, { minutes }))
    })
    motion.dataset.testid = row.paused ? 'resume' : 'pause'
    motion.ariaLabel = row.paused ? '실시간 활동 재개' : '실시간 활동 일시정지'
    motion.replaceChildren(icon(row.paused ? 'play' : 'pause'))
    bind(motion, run(actions.resume ?? actions.pause))
    measures.forEach((item, index) => {
      const [, , field, suffix] = metrics[index]
      item.lastElementChild.textContent = count(row[field]) + suffix
    })
    plot()
  }
}
