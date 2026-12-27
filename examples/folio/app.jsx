import { onLeave } from '../../adapters/page.mjs'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { direct, guidance, openTask } from '#kkwari-interface'
import { confirmed } from '../../adapters/recovery.mjs'
import { useKkwari } from '../../adapters/react.mjs'
import { Avatar, Dialog, DialogFeedback, Icon } from './ui.jsx'

const root = document.getElementById('app')
const { screen, actor } = root.dataset
const protocol = new URL(location.href).searchParams.get('transport')
const transport = ['ws', 'sse'].includes(protocol)
  ? protocol
  : screen === 'room'
    ? 'mixed'
    : direct
      ? screen === 'live'
        ? 'sse'
        : 'ws'
      : 'legacy'
document.body.dataset.transport = transport
const people = JSON.parse(root.dataset.accounts)
const current = people.find((p) => p.name === actor)
const pages = [
  ['shop', '스토어'],
  ['live', '라이브'],
  ['feed', '피드'],
  ...(transport === 'legacy' ? [] : [['room', '라이브 룸']]),
]

const messages = {
  RESULT_UNKNOWN: '처리 여부를 확인하지 못했습니다. 보내기 전에 저장된 결과부터 확인해 주세요.',
  RECONNECTING: '연결을 다시 열고 있습니다.',
  INVALID_INPUT: '입력한 내용을 확인해 주세요.',
  NOT_ALLOWED: '현재 상태에서 실행할 수 없습니다.',
  NOT_FOUND: '요청한 항목을 찾을 수 없습니다. 최신 상태를 다시 확인해 주세요.',
  STALE_RESOURCE: '다른 곳에서 값이 바뀌어 요청이 반영되지 않았습니다. 최신 내용을 확인해 주세요.',
  STALE_VIEW: '다른 화면에서 변경이 있었습니다. 최신 내용을 확인한 후 다시 시도해 주세요.',
  BUSY: '갱신 중입니다. 잠시 후 다시 시도해 주세요.',
  EXPIRED: '연결 시간이 만료되었습니다. 페이지를 다시 열어 주세요.',
  FORBIDDEN: '접근 권한이 바뀌었습니다. 다시 열어 주세요.',
  TRANSPORT: '서버 응답을 받지 못했습니다. 마지막으로 확인한 내용을 표시합니다.',
  INVALID_RESPONSE: '응답을 검증할 수 없어 이전 내용을 유지합니다.',
  DISCONNECTED: '연결이 끊겼습니다. 페이지를 다시 열어 최신 상태를 확인해 주세요.',
  UNAVAILABLE: '서버에 저장할 수 없습니다. 잠시 후 다시 확인해 주세요.',
}
function navigate(path) {
  if ((direct && !protocol) || path === 'room' || transport === 'legacy') return '/' + path
  const via = transport === 'mixed' ? (path === 'live' ? 'sse' : 'ws') : transport
  return '/' + path + '?transport=' + via
}
export function Header({ inspect, active = screen }) {
  const [menu, setMenu] = useState(false)
  const trigger = useRef(null)
  const node = useRef(null)
  useEffect(() => {
    if (!menu) return
    const leave = (e) => {
      if (!node.current?.contains(e.target)) setMenu(false)
    }
    const escape = (e) => {
      if (e.key === 'Escape') {
        setMenu(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', leave)
    document.addEventListener('focusin', leave)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', leave)
      document.removeEventListener('focusin', leave)
      document.removeEventListener('keydown', escape)
    }
  }, [menu])
  return (
    <>
      <a className="skip" href="#content">
        본문으로
      </a>
      <header>
        <div className="frame nav">
          <a href={navigate('shop')} className="brand">
            <img src="/layers.svg" width="44" height="40" alt="" />
            Folio
          </a>
          <nav aria-label="주요 메뉴">
            {pages.map(([path, name]) => (
              <a key={path} href={navigate(path)} aria-current={active === path ? 'page' : undefined}>
                {name}
              </a>
            ))}
          </nav>
          <div ref={node} className="profile">
            <button
              className="identity"
              ref={trigger}
              aria-expanded={menu}
              aria-label={current.label + ' 계정 메뉴'}
              onClick={() => setMenu(!menu)}
            >
              <Avatar name={actor} />
              {current.label}
              <Icon name="down" size={19} />
            </button>
            {menu && (
              <div className="accounts panel">
                <p>다른 계정으로 열기</p>
                {people
                  .filter((p) => p.name !== actor)
                  .map((p) => (
                    <a
                      key={p.name}
                      href={p.url + location.pathname + location.search}
                      target="_blank"
                      rel="noopener"
                    >
                      <Avatar name={p.name} />
                      {p.label}
                      <Icon name="arrow" size={18} />
                    </a>
                  ))}
                {inspect && (
                  <button
                    onClick={() => {
                      setMenu(false)
                      inspect()
                    }}
                  >
                    <Icon name="monitor" size={19} />
                    컨트롤러 기록
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </header>
    </>
  )
}

const ReactFacts = lazy(async () => ({ default: (await import('../readers/ReactFacts.jsx')).Facts }))
const modes = { trace: '전달 기록', react: 'React 목록', vue: 'Vue 표' }

function Inspector({ controller, log, onClose }) {
  const [mode, setMode] = useState('trace')
  const panel = useRef(null)
  useEffect(() => {
    if (mode === 'react') return
    let mounted = true,
      dispose
    const module = mode === 'vue' ? import('../readers/VueFacts.mjs') : import('./inspect.mjs')
    module.then((m) => {
      if (mounted) dispose = m.mount(panel.current, controller, log)
    })
    return () => {
      mounted = false
      dispose?.()
    }
  }, [controller, log, mode])
  return (
    <Dialog title="컨트롤러 기록" onClose={onClose} wide>
      <div className="reader-switch" role="group" aria-label="같은 데이터의 표시 방식">
        {Object.entries(modes).map(([id, label]) => (
          <button
            type="button"
            key={id}
            aria-pressed={mode === id}
            onClick={(event) => {
              event.currentTarget.closest('dialog').scrollTop = 0
              setMode(id)
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {mode === 'react' ? (
        <div className="facts-view">
          <Suspense fallback="불러오는 중입니다.">
            <ReactFacts store={controller} />
          </Suspense>
        </div>
      ) : (
        <div key={mode} className={mode === 'vue' ? 'facts-view' : undefined} ref={panel}>
          불러오는 중입니다.
        </div>
      )}
    </Dialog>
  )
}

const closedView = { rows: [], actions: [], busy: false, revision: '', code: 'CLOSED' }
export function useTask(controller, store = controller, reopen = () => location.reload()) {
  const view = useKkwari(store) ?? closedView
  const feedbackLife = useRef()
  useEffect(() => {
    const life = new AbortController()
    feedbackLife.current = life.signal
    return () => life.abort()
  }, [])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const waiting = view.busy
  const offer = (name) => view.actions.find((a) => a.action === name)
  const can = (name) => !waiting && !!offer(name)
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 3200)
    return () => clearTimeout(timer)
  }, [notice])
  async function send(command, input = {}, success = '') {
    if (waiting) return false
    // Multi-step controls can retain the exact offer the user saw.
    const action = typeof command === 'string' ? offer(command) : command
    if (!action) return false
    setError('')
    setNotice('')
    try {
      const next = await controller.send(action, input)
      if (!(await confirmed(next, feedbackLife.current))) {
        // This is the result of the submitted command. A subsequent live read
        // may already have cleared the transient error in the current view.
        if (next.code === 'STALE_RESOURCE') setError(messages[next.code])
        return false
      }
      if (success) setNotice(success)
      return true
    } catch (e) {
      if (e.code === 'BUSY') return false
      setError(messages[e.code] ?? '처리하지 못했습니다. 다시 확인해 주세요.')
      return false
    }
  }
  const { confirming, retry } = guidance(view)
  const problem =
    (confirming && '저장 여부가 아직 확인되지 않았습니다. 다시 확인하면 처리 결과만 조회합니다.') ||
    (!view.busy && view.code && messages[view.code]) ||
    error ||
    (!view.busy && view.code ? '처리 결과를 확인해 주세요.' : '')
  const feedback = problem && (
    <div className="problem" role="alert">
      <span>{problem}</span>
      {view.code ? (
        <button type="button" disabled={waiting} onClick={() => (retry ? send(retry) : reopen())}>
          {retry ? '다시 확인' : '다시 연결'}
        </button>
      ) : (
        <button type="button" className="icon" aria-label="알림 닫기" onClick={() => setError('')}>
          <Icon name="close" size={18} />
        </button>
      )}
    </div>
  )
  return { view, waiting, offer, can, send, feedback, notice, confirming, problem }
}
export function TaskPage({ Page, controller, store = controller, active = screen, reopen }) {
  const { view, waiting, offer, can, send, feedback, notice, confirming, problem } = useTask(
    controller,
    store,
    reopen,
  )
  return (
    <>
      <main
        id="content"
        className={'frame ' + active}
        data-revision={view.revision}
        data-sequence={view.rows[0]?.sequence}
        aria-busy={waiting}
      >
        {feedback}
        {view.rows[0] && (
          <DialogFeedback.Provider value={feedback}>
            <Page
              data={view.rows[0]}
              query={active === 'shop' ? controller.query : undefined}
              can={can}
              offer={offer}
              send={send}
              waiting={waiting}
              confirming={confirming}
              problem={problem}
              actor={actor}
            />
          </DialogFeedback.Provider>
        )}
      </main>

      <div role="status" className="toast">
        {notice}
      </div>
    </>
  )
}
function Workspace({ Page, controller, log, reopen }) {
  const [inspect, setInspect] = useState(false)
  return (
    <>
      <Header inspect={() => setInspect(true)} />
      <TaskPage Page={Page} controller={controller} reopen={reopen} />
      <footer className="frame">
        <span>Folio 로컬 예제 · 실제 결제와 배송은 진행되지 않습니다.</span>
        <button onClick={() => setInspect(true)}>
          <Icon name="monitor" size={17} />
          컨트롤러 기록
        </button>
      </footer>
      {inspect && <Inspector controller={controller} log={log} onClose={() => setInspect(false)} />}
    </>
  )
}

export function start(Page) {
  const app = createRoot(root)
  const life = new AbortController()
  let currentConnection,
    opening = false
  const reopen = async () => {
    if (opening || life.signal.aborted) return
    opening = true
    currentConnection?.close()
    try {
      const connection = await openTask({ base: '/' + screen, signal: life.signal, transport })
      if (life.signal.aborted) return connection.close()
      currentConnection = connection
      const { controller } = connection
      const log = []
      let frame = 0
      function record(v) {
        if (!v.revision) {
          log.length = 0
          return
        }
        log.unshift({
          at: new Date().toLocaleTimeString('ko-KR', { hour12: false }),
          number: ++frame,
          controls: v.revision.split('.').at(-1),
          sequence: v.rows[0]?.sequence,
          state: v.busy ? '처리 중' : (v.code ?? '확정'),
          actions: v.actions.length,
        })
        if (log.length > 40) log.pop()
      }
      controller.watch(record)
      app.render(
        <Workspace
          key={controller.getSnapshot().revision}
          Page={Page}
          controller={controller}
          log={log}
          reopen={reopen}
        />,
      )
    } catch (error) {
      if (!life.signal.aborted)
        app.render(
          <main className="frame">
            <h1>연결을 확인해 주세요</h1>
            <p>
              {['WASM_UNAVAILABLE', 'WORKER_FAILED'].includes(error.code)
                ? '브라우저에서 업무 모듈을 열지 못했습니다. 새로고침해 주세요.'
                : '업무 데이터를 받을 수 없습니다.'}
            </p>
            <button className="primary" onClick={reopen}>
              다시 연결
            </button>
          </main>,
        )
    } finally {
      opening = false
    }
  }
  reopen()
  onLeave(() => {
    life.abort()
    currentConnection?.close()
    app.unmount()
  })
}
