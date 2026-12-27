import { remoteSession } from '../runtime/remote.mjs'
import { workerSession } from './worker-session.mjs'
import { externalStore } from '../runtime/store.mjs'
import { controls } from './format.mjs'

const html = document.documentElement
const main = document.querySelector('main')
const info = document.querySelector('aside')
const log = document.querySelector('.history ol')
const buttons = [...document.querySelectorAll('nav button')]
const loaders = {
  react: () => import('./react.jsx'),
  vue: () => import('./vue.mjs'),
  json: () => import('./json.mjs'),
}
const bootstrap = document.querySelector('#bootstrap')
const boot = JSON.parse(bootstrap.textContent)
bootstrap.remove()

function displayError(code, diagnostic) {
  info.hidden = !code
  info.textContent = ''
  if (!code) return
  const message =
    {
      STALE_VIEW: '다른 명령이 먼저 처리됐습니다.',
      BUSY: '처리 중인 작업을 기다려 주세요.',
      FORBIDDEN: '이 실행이 끝났거나 권한이 없습니다.',
      INVALID_FORMAT: '숫자를 앞자리 0이나 지수 표기 없이 입력해 주세요.',
      INVALID_INPUT: '입력한 값을 확인해 주세요.',
    }[code] ?? '서버 응답을 확인할 수 없습니다.'
  info.textContent = message + ' ' + (diagnostic?.path ?? code) + ' '
  const restart = document.createElement('a')
  restart.href = location.href
  restart.textContent = '새로 열기'
  info.append(restart)
}
function trace(row) {
  const li = document.createElement('li')
  for (const text of [
    String(row.revision).padStart(2, '0'),
    row.phase,
    row.request ?? '—',
    row.afterMs === null ? '' : row.afterMs + ' ms',
  ]) {
    const cell = document.createElement('span')
    cell.textContent = text
    li.append(cell)
  }
  log.append(li)
  if (log.children.length > 100) log.firstElementChild.remove()
  document.querySelector('#phase').textContent = row.phase
}

let unmount,
  selection = 0
const initial = html.dataset.renderer
boot.trace.forEach(trace)
let session, props

async function show(name, hydrate = false) {
  const version = ++selection
  const module = await loaders[name]()
  if (version !== selection) return
  if (!hydrate) {
    unmount?.()
    main.replaceChildren()
  }
  html.dataset.renderer = name
  for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.view === name))
  unmount = module.mount(main, props, hydrate)
  main.inert = false
  html.dataset.ready = 'true'
}

try {
  const worker = boot.runtime === 'worker'
  session = await (worker ? workerSession : remoteSession)(boot, trace)
  const store = externalStore(session)
  props = { store, fields: boot.fields, controls: controls(store, displayError) }
  await show(initial, !worker)
  for (const button of buttons)
    button.addEventListener('click', () => {
      const next = button.dataset.view
      if (html.dataset.renderer === next) {
        selection++
        return
      }
      show(next).catch(() => displayError('RENDERER_UNAVAILABLE'))
    })
} catch {
  displayError('RENDERER_UNAVAILABLE')
}

window.addEventListener('pagehide', (event) => {
  if (event.persisted) return
  selection++
  unmount?.()
  session?.close()
})
