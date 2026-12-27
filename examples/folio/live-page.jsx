import { useEffect, useRef, useState } from 'react'
import { Icon, Print, number, stamp, won } from './ui.jsx'

const measures = [
  { title: '요청 수', chart: '요청 추이', series: 'requests', total: 'requestCount', suffix: '건' },
  { title: '주문 수', chart: '주문 추이', series: 'orders', total: 'orderCount', suffix: '건' },
  { title: '주문 금액', chart: '주문 금액 추이', series: 'amountKrw', total: 'revenueKrw', suffix: '원' },
  { title: '피드 활동', chart: '피드 활동 추이', series: 'interactions', total: 'actionCount', suffix: '건' },
]
const kinds = {
  order: ['receipt', '주문 접수'],
  cancel: ['reset', '주문 취소'],
  printing: ['box', '제작 시작'],
  shipped: ['box', '발송 완료'],
  publish: ['post', '피드에 새 글'],
  like: ['heart', '좋아요'],
  comment: ['comment', '새 댓글'],
  delete: ['bin', '게시글 삭제'],
}
const compact = new Intl.NumberFormat('ko-KR', { notation: 'compact', maximumFractionDigits: 1 })
const ticks = (peak) => {
  const power = 10 ** Math.floor(Math.log10(Math.max(peak / 4, 1)))
  return [1, 2, 2.5, 5, 10].map((x) => Math.ceil(x * power)).find((n) => 4 * n >= peak)
}

function Chart({ points, measure, minutes }) {
  const svg = useRef(null)
  const [width, setWidth] = useState(780),
    [index, setIndex] = useState(null)
  useEffect(() => {
    const watch = new ResizeObserver((entries) =>
      setWidth(Math.max(220, Math.round(entries[0].contentRect.width))),
    )
    watch.observe(svg.current)
    return () => watch.disconnect()
  }, [])
  const small = width < 540
  const height = small ? 235 : 300,
    top = 14,
    left = measure.series === 'amountKrw' ? 64 : 37,
    right = width - 22,
    baseline = height - 36
  const peak = Math.max(...points.map((p) => p[measure.series])),
    step = ticks(peak)
  const end = points.length - 1
  const dx = (right - left) / Math.max(1, end)
  const x = (i) => left + i * dx,
    y = (v) => baseline - (v / (step * 4)) * (baseline - top)
  const path = points
    .map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(2) + ',' + y(p[measure.series]).toFixed(2))
    .join(' ')
  const clamp = (i) => Math.min(Math.max(0, i), end)
  const cursor = clamp(index ?? end)
  const point = points[cursor]
  const text = (p) => number(p[measure.series]) + measure.suffix
  const px = x(cursor),
    py = y(point[measure.series])
  const box = Math.max(0, Math.min(width - 156, px - 78)),
    by = py < 75 ? py + 10 : py - 70
  const move = (e) => {
    const matrix = svg.current.getScreenCTM()
    if (!matrix) return
    const local = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse())
    setIndex(clamp(Math.round((local.x - left) / dx)))
  }
  return (
    <section className="panel chart">
      <div className="chart-head">
        <h2>{measure.chart}</h2>
        <span>{minutes}초 단위</span>
      </div>
      <svg
        ref={svg}
        className="graph"
        viewBox={'0 0 ' + width + ' ' + height}
        role="slider"
        tabIndex={0}
        aria-label={measure.chart + ' · 좌우 방향키로 관측 시각 이동'}
        aria-valuetext={stamp(point.at) + ' ' + text(point)}
        aria-valuemin={0}
        aria-valuemax={end}
        aria-valuenow={cursor}
        onPointerDown={(e) => {
          if (e.pointerType !== 'mouse') e.currentTarget.focus({ preventScroll: true })
          move(e)
        }}
        onPointerMove={move}
        onPointerCancel={() => setIndex(null)}
        onPointerLeave={(e) => {
          // Touch generates a leave on lift. Keep the selected time readable.
          if (e.pointerType === 'mouse') setIndex(null)
        }}
        onFocus={() => setIndex((value) => value ?? end)}
        onBlur={() => setIndex(null)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') return setIndex(null)
          const key = {
            ArrowLeft: cursor - 1,
            ArrowRight: cursor + 1,
            ArrowDown: cursor - 1,
            ArrowUp: cursor + 1,
            Home: 0,
            End: end,
          }[e.key]
          if (key != null) {
            e.preventDefault()
            setIndex(clamp(key))
          }
        }}
      >
        <defs>
          <linearGradient id="area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#163fff" stopOpacity=".23" />
            <stop offset="100%" stopColor="#163fff" stopOpacity=".055" />
          </linearGradient>
        </defs>
        {[0, 1, 2, 3, 4].map((n) => (
          <g key={n}>
            <line x1={left} x2={right} y1={y(step * n)} y2={y(step * n)} className={n ? 'dotted' : 'axis'} />
            <text textAnchor="end" x={left - 9} y={y(step * n) + 5}>
              {compact.format(step * n)}
            </text>
          </g>
        ))}
        {Array.from({ length: small ? 3 : 7 }, (_, i) => Math.round((i * end) / (small ? 2 : 6))).map((i) => (
          <text key={i} x={Math.min(width - 32, Math.max(32, x(i)))} y={baseline + 28} textAnchor="middle">
            {stamp(points[i].at)}
          </text>
        ))}
        <path d={path + ' L' + x(end) + ',' + baseline + ' H' + left + ' Z'} fill="url(#area)" />
        <path
          d={path}
          stroke="#153aff"
          strokeWidth={small ? 2.2 : 2.65}
          fill="none"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {index !== null && (
          <line x1={px} x2={px} y1={top} y2={baseline} stroke="#153aff" strokeDasharray="4,4" />
        )}
        <circle cx={px} cy={py} r="5" fill="#fff" stroke="#153aff" strokeWidth="2.6" />
        {index !== null && (
          <g className="tooltip" transform={'translate(' + box + ' ' + by + ')'}>
            <rect width="156" height="58" rx="7" fill="#101426" />
            <text x="78" y="21" textAnchor="middle">
              {stamp(point.at)}
            </text>
            <text x="78" y="43" textAnchor="middle">
              {text(point)}
            </text>
          </g>
        )}
      </svg>
    </section>
  )
}

function Recent({ events }) {
  return (
    <section className="panel recent">
      <h2>최근 활동</h2>
      {!events.length ? (
        <div className="quiet">
          <Icon name="clock" size={32} />
          <p>아직 활동이 없습니다.</p>
          <a href="/shop">
            스토어로 이동 <Icon name="arrow" size={17} />
          </a>
        </div>
      ) : (
        <ol>
          {events.map((e) => {
            const [icon, title] = kinds[e.kind]
            const detail = e.detail === 'post' || e.detail === 'unlike' ? '피드' : e.detail
            return (
              <li key={e.eventNumber}>
                <span className="event-symbol">
                  <Icon name={icon} />
                </span>
                <div>
                  <strong>{e.detail === 'unlike' ? '좋아요 취소' : title}</strong>
                  <p title={detail}>{detail}</p>
                </div>
                <time dateTime={new Date(e.at * 1000).toISOString()}>{stamp(e.at)}</time>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
function Sales({ sales }) {
  return (
    <section className="panel sales">
      <div className="chart-head">
        <h2>상품별 판매 현황</h2>
        <span>누적 · 취소 및 배송비 제외</span>
      </div>
      <table>
        <thead>
          <tr>
            {['상품', '판매 수량', '판매 금액', '남은 수량'].map((name) => (
              <th key={name} scope="col">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sales.map((s) => (
            <tr key={s.sku} data-sku={s.sku}>
              <th scope="row">
                <a href={'/shop?sku=' + s.sku}>
                  <span className="strip">
                    <Print sku={s.sku} />
                  </span>
                  {s.title}
                </a>
              </th>
              <td>{number(s.sold)}</td>
              <td>{won(s.salesKrw)}</td>
              <td>{number(s.available)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
export function Live({ data, send, can, problem }) {
  const [selected, setSelected] = useState(0)
  const toggle = data.paused ? 'pulse.resume' : 'pulse.pause'
  return (
    <>
      <div className="live-tools">
        <h1>라이브 리포트</h1>
        <span className={'indicator' + (data.paused || problem ? ' stopped' : '')}>
          {problem ? '갱신 지연' : data.paused ? '일시정지' : '실시간'}
        </span>
        <div className="range" role="group" aria-label="집계 구간">
          {[1, 5, 15].map((m) => (
            <button
              key={m}
              aria-pressed={data.minutes === m}
              disabled={!can('pulse.read')}
              onClick={() => send('pulse.read', { minutes: m })}
            >
              {m}분
            </button>
          ))}
        </div>
        <button
          className="pause"
          aria-label={data.paused ? '실시간 재개' : '일시정지'}
          disabled={!can(toggle)}
          onClick={() => send(toggle)}
        >
          <Icon name={data.paused ? 'play' : 'pause'} fill size={23} />
        </button>
      </div>
      <div role="group" aria-label="그래프 지표" className="metrics">
        {measures.map(({ title, total, series }, i) => (
          <button
            key={total}
            aria-pressed={selected === i}
            onClick={() => setSelected(i)}
            data-metric={total}
            data-value={data[total]}
          >
            <span>{title}</span>
            <strong>
              {series === 'amountKrw' ? '₩' : ''}
              {number(data[total])}
            </strong>
          </button>
        ))}
      </div>
      <div className="live-grid">
        <Chart points={data.points} minutes={data.minutes} measure={measures[selected]} />
        <Recent events={data.recent} />
      </div>
      <Sales sales={data.sales} />
      <p className="method">
        기준 시각 {stamp(data.asOf)} · 요청 수에는 이 화면의 조회가 포함됩니다. 주문 금액은 배송비를 포함하고
        취소한 주문은 제외합니다.
      </p>
    </>
  )
}
