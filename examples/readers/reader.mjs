// This example runs on a separate origin. Both consumers share one immutable
// snapshot. Loading another framework does not contact the public data source.
import { openPublished } from '../../adapters/published.mjs'
import { openBrowserView } from '../../adapters/view-events.mjs'
import { actions } from './actions.mjs'
import { notice } from '../../publication/render/format.mjs'
const pageUrl = KKWARI_DOCUMENT_URL
const find = (selector) => document.querySelector(selector)
const message = find('[role=status]')
const loaders = { react: () => import('./ReactFacts.jsx'), vue: () => import('./VueFacts.mjs') }
const mounted = new Map()
const buttons = [...document.querySelectorAll('[data-view]')]
const refresh = find('#refresh')
const initial = loaders.react()
find('#original').href = pageUrl
let connection,
  store,
  unsubscribe,
  disposed = false
function showText() {
  const view = store.getSnapshot()
  actions(find('#actions'), store, message)
  if (view.busy) return
  const doc = view.page ?? {
    title: '인쇄 작업실',
    summary: '조건을 바꿔 결과를 확인하세요. 표시 방식을 바꿔도 현재 작업은 유지됩니다.',
    image: { url: '/print.webp', alt: '주황색 해와 푸른 산이 찍힌 포스터와 잉크 롤러' },
    paragraphs: [],
    lang: view.lang,
    demo: true,
  }
  document.title = doc.title + ' · kkwari'
  find('h1').textContent = doc.title
  find('.lead').textContent = doc.summary
  const img = find('.print')
  img.alt = doc.image.alt
  img.src = doc.image.url
  find('#notes').replaceChildren(
    ...doc.paragraphs.map((text) => {
      const p = document.createElement('p')
      p.className = 'copy'
      p.textContent = text
      return p
    }),
  )
  find('#json').hidden = !view.page
  if (view.page) find('#json').href = pageUrl + 'document.json?v=' + view.revision
  find('#revision').textContent = view.page ? view.revision.slice(0, 12) : ''
  find('#notice').textContent = notice({ ...doc, lang: view.lang })
}
async function select(name) {
  for (const button of buttons) button.disabled = true
  try {
    if (!mounted.has(name)) {
      const { mount } = await loaders[name]()
      if (disposed) return
      mounted.set(name, mount(find('#' + name), store))
    }
    for (const button of buttons) {
      const active = button.dataset.view === name
      button.setAttribute('aria-pressed', String(active))
      find('#' + button.dataset.view).hidden = !active
    }
  } catch {
    message.textContent = '표시 방식을 불러올 수 없습니다. 다시 선택해 주세요.'
  } finally {
    for (const button of buttons) button.disabled = false
  }
}
try {
  const [data, react] = await Promise.all([
    KKWARI_REMOTE ? openBrowserView() : openPublished(pageUrl),
    initial,
  ])
  connection = data
  store = data.controller
  refresh.hidden = !connection.refresh
  showText()
  unsubscribe = store.subscribe(showText)
  mounted.set('react', react.mount(find('#react'), store))
  find('#intro').hidden = false
  find('.facts').hidden = false
  for (const button of buttons) button.addEventListener('click', () => select(button.dataset.view))
  refresh.addEventListener('click', async () => {
    refresh.disabled = true
    message.textContent = '문서를 읽고 있습니다.'
    try {
      const previous = store.getSnapshot()
      const fresh = await connection.refresh()
      message.textContent = fresh === previous ? '같은 버전입니다.' : '새 버전으로 바뀌었습니다.'
    } catch {
      message.textContent = '새 문서를 받을 수 없어 이전 버전을 표시합니다.'
    } finally {
      refresh.disabled = false
    }
  })
} catch {
  message.textContent = '문서를 열 수 없습니다. 공개 서버 연결을 확인한 뒤 페이지를 새로고침해 주세요.'
}
window.addEventListener('pagehide', (event) => {
  disposed = true
  if (event.persisted) {
    find('#intro').hidden = true
    find('.facts').hidden = true
  }
  unsubscribe?.()
  for (const unmount of mounted.values()) unmount()
  connection?.close()
})

window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload()
})
