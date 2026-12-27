// One owner for the page. Mounting a widget, switching artwork or typing a
// post never opens another connection or decides whether a write is valid.
import { onLeave } from '../../adapters/page.mjs'
import { createRoot } from 'react-dom/client'
import { Header } from './app.jsx'
import { Overview } from './overview.jsx'
import { direct, openApp, openTask } from '#kkwari-interface'

const routes = { shop: '스토어', live: '라이브', feed: '피드' }
const mode = document.body.dataset.transport
const transport = (key) => (mode === 'mixed' ? (key === 'live' ? 'sse' : 'ws') : mode)
const link = (key) => (direct && mode === 'mixed' ? '/' + key : '/' + key + '?transport=' + transport(key))
const keys = Object.keys(routes)

const life = new AbortController()
const root = createRoot(document.querySelector('#app'))
onLeave(() => {
  root.unmount()
  life.abort()
})
async function start() {
  const tasks = Object.fromEntries(
    keys.map((key) => [key, (signal) => openTask({ base: '/' + key, transport: transport(key), signal })]),
  )
  const { controller } = await openApp(tasks, { signal: life.signal })
  if (life.signal.aborted) return
  const section = (key) => ({ controller, store: controller.select((view) => view[key]) })
  root.render(
    <>
      <Header />
      <Overview section={section} link={link} />
      <footer className="frame room-links">
        {keys.map((key) => (
          <a key={key} href={link(key)}>
            {routes[key]} · {transport(key) === 'sse' ? 'SSE' : 'WebSocket'}
          </a>
        ))}
      </footer>
    </>,
  )
}
start().catch(() => {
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
