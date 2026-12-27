// A document owns one composition. Navigation, framework mounting and
// view lifetimes have no access to task openers, network links or grants.
import { createRef, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { onLeave } from '../adapters/page.mjs'
import { openRoom } from './room-tasks.mts'
import { roomSlots } from './contracts.mts'
import { Header, TaskPage } from '../examples/folio/app.jsx'
import { Overview } from '../examples/folio/overview.jsx'
import { Shop } from '../examples/folio/shop-page.jsx'
import { Live } from '../examples/folio/live-page.jsx'
import { Feed } from '../examples/folio/feed-page.jsx'

const pages = { shop: Shop, live: Live, feed: Feed }
const keys = roomSlots
const mode = document.body.dataset.transport
const via = (key) => (mode === 'mixed' ? (key === 'live' ? 'sse' : 'ws') : mode)
const href = (key) => '/' + key + (mode === 'mixed' ? '' : '?transport=' + via(key))

function route() {
  const q = new URLSearchParams(location.search)
  const id = q.get('panel')
  return { id: keys.includes(id) ? id : 'room', sku: q.get('sku') }
}
function Summary({ controller }) {
  const el = useRef(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let dispose,
      active = true
    import('./summary.mjs')
      .then(({ mount }) => {
        if (active) dispose = mount({ main: el.current, controller })
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
      dispose?.()
    }
  }, [controller])
  return failed ? (
    <p role="alert">요약 화면을 열 수 없습니다. 기본 화면에서 계속할 수 있습니다.</p>
  ) : (
    <div ref={el} data-summary="" />
  )
}

const count = createRef()
function Desk({ controller, section, title }) {
  const [{ id, sku }, setRoute] = useState(route)
  const [layout, setLayout] = useState('main')
  const primary = layout === 'main' || layout === 'both'
  const summary = layout === 'summary' || layout === 'both'
  function change() {
    setRoute(route())
    setLayout((old) => (old === 'both' ? old : 'main'))
  }
  useEffect(() => {
    window.addEventListener('popstate', change)
    return () => window.removeEventListener('popstate', change)
  }, [])
  useEffect(() => {
    document.title = title(id) + ' · Folio'
    document.body.dataset.panel = id
  }, [id, title])
  function navigate(e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    const anchor = e.target.closest('a[href]')
    if (
      !anchor ||
      anchor.hasAttribute('download') ||
      anchor.target ||
      anchor.getAttribute('href').startsWith('#')
    )
      return
    const dest = new URL(anchor.href)
    const key = dest.pathname.slice(1)
    if (dest.origin !== location.origin || (key !== 'room' && !keys.includes(key))) return
    e.preventDefault()
    const target = new URL('/room', location.origin)
    if (mode !== 'mixed') target.searchParams.set('transport', mode)
    if (key !== 'room') target.searchParams.set('panel', key)
    if (key === 'shop' && dest.searchParams.has('sku'))
      target.searchParams.set('sku', dest.searchParams.get('sku'))
    if (location.href !== target.href) history.pushState(null, '', target)
    change()
    window.scrollTo(0, 0)
  }
  return (
    <div onClick={navigate}>
      <Header active={id} />
      <section className="frame room-switch" aria-label="화면 구성">
        <span className="room-label">이 탭의 엔진</span>
        <span ref={count} className="room-count" />
        <label>
          보기
          <select aria-label="라이브 룸 화면" value={layout} onChange={(e) => setLayout(e.target.value)}>
            <option value="main">기본 화면 · React</option>
            <option value="both">요약 함께 보기 · React + Vue</option>
            <option value="summary">요약만 보기 · Vue</option>
            <option value="off">화면 모두 분리</option>
          </select>
        </label>
      </section>
      {summary && (
        <section className="frame summary-pane" aria-label="실시간 요약">
          <Summary controller={controller} />
        </section>
      )}
      {primary ? (
        id === 'room' ? (
          <Overview section={section} link={href} />
        ) : (
          <TaskPage key={id + '-' + sku} active={id} Page={pages[id]} {...section(id)} />
        )
      ) : (
        <main id="content" className="frame room-blank">
          <h1>{summary ? '요약만 보고 있습니다' : '화면을 모두 분리했습니다'}</h1>
          <p>장바구니, 피드, 차트는 이 탭의 엔진에서 계속 갱신됩니다.</p>
          <button className="primary" onClick={() => setLayout('main')}>
            기본 화면 연결
          </button>
        </main>
      )}
      <footer className="frame room-links">
        {keys.map((key) => (
          <a key={key} href={href(key)}>
            {title(key)} · {via(key) === 'sse' ? 'SSE' : 'WebSocket'}
          </a>
        ))}
      </footer>
    </div>
  )
}

const life = new AbortController()
const root = createRoot(document.querySelector('#app'))
onLeave(() => {
  root.unmount()
  life.abort()
})
async function start(title) {
  const { controller } = await openRoom(via, {
    signal: life.signal,
    onObservers(n) {
      if (count.current) count.current.textContent = '화면 구독 ' + n + '개'
    },
  })
  if (life.signal.aborted) return
  const sections = Object.fromEntries(
    keys.map((key) => [key, { controller, store: controller.select((v) => v[key]) }]),
  )
  root.render(<Desk controller={controller} section={(key) => sections[key]} title={title} />)
}
// Receive titles from the entry. Importing the entry's page registry here
// would add a shared JS request to the startup of every standalone screen.
export function mount(title) {
  start(title).catch(() => {
    if (!life.signal.aborted)
      root.render(
        <main className="frame">
          <h1>연결을 확인해 주세요</h1>
          <button className="primary" onClick={() => location.reload()}>
            다시 연결
          </button>
        </main>,
      )
  })
}
