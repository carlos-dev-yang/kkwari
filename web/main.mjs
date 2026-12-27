import { connect } from '../runtime/client.mjs'
import { transport } from './transport.mjs'
import { $, notify } from './dom.mjs'
import { bookingView, editionView, quoteInput } from './screen.mjs'
import { registerModules, surface } from './forms.mjs'
import { inspector } from './inspector.mjs'
import manifest from '../manifest.mjs'
import { pageTitle } from './subject.mjs'

const profile = manifest.profiles[0].profile
const config = $('configure')
registerModules(config.elements.example, manifest)
const mode = $('mode')
const settings = () => ({ drop: $('drop').checked, compete: $('compete').checked })
let run
function connection(state, label) {
  $('connection').dataset.state = state
  $('connection').textContent = label
}
function lock(busy) {
  for (const id of ['mode', 'restart', 'drop', 'compete']) $(id).disabled = busy
  $('compare').disabled = busy || !run?.session || run?.inspect.trace.truncated
  $('work').setAttribute('aria-busy', String(busy))
}
function problem(error) {
  if (
    ['INVALID_INPUT', 'INVALID_FORMAT', 'INVALID_TYPE', 'OUT_OF_RANGE', 'DUPLICATE_KEY'].includes(
      error.code,
    )
  )
    return notify('입력한 값과 정수 범위를 확인해 주세요.')
  if (error.code === 'STALE_VIEW') return notify('화면이 변경되었습니다. 최신 내용을 검토해 주세요.')
  if (['CLOSED', 'BUSY'].includes(error.code)) return
  connection('error', '연결 끊김')
  $('hint').textContent = '실행 위치를 바꾸거나 새 실험을 시작해 주세요.'
  $('primary').disabled = true
  $('invoke').disabled = true
  notify('엔진과 연결할 수 없습니다.')
}

async function start({ scope = 'review', example = 'booking' } = {}) {
  document.title = pageTitle(example)
  if (example !== 'booking') {
    document.querySelector('script[type="application/ld+json"]')?.remove()
    document.querySelector('link[rel="alternate"][type="application/json"]')?.remove()
  }
  $('notification').hidden = true
  const prior = run
  const current = { scope, example, busy: false }
  run = current
  const execute = async (task) => {
    if (run !== current || current.busy) return
    current.busy = true
    lock(true)
    try {
      await task()
    } catch (e) {
      if (run === current) problem(e)
    } finally {
      current.busy = false
      if (run === current) lock(false)
    }
  }
  const custom = !['booking', 'edition'].includes(example) ? surface(example, manifest) : null
  $('generated').hidden = !custom
  const inspect = inspector({ manifest, profile, scope, example, execute, custom })
  current.inspect = inspect
  lock(true)
  prior?.session?.close()
  $('reservation').hidden = example !== 'booking'
  $('edition').hidden = example !== 'edition'
  $('estimate').reset()
  $('primary').disabled = true
  $('label').textContent = '엔진 연결 중'
  $('undo').disabled = true
  connection('starting', '연결 중')
  try {
    const port = await transport({ mode: mode.value, scope, profile, observe: inspect.observe, settings })
    const session = await connect(port, { scope, profile })
    if (run !== current) return session.close()
    current.session = session
    const render = custom?.render ?? (example === 'edition' ? editionView : bookingView)
    session.watch((view) => {
      render(session, view, execute)
      inspect.render(session, view)
    })
    connection('online', '엔진 연결됨')
    if (example === 'edition') await session.dispatchForm('edition.quote', quoteInput())
    else if (example === 'booking')
      await session.dispatch('workshop.read', { workshopId: $('reservation').dataset.workshop })
  } catch (e) {
    if (run === current) problem(e)
  } finally {
    if (run === current) lock(false)
  }
}

const fields = manifest.commands.find((c) => c.action === 'edition.quote').inputSchema.properties
for (const [name, field] of Object.entries(fields)) {
  const control = $('estimate').elements[name]
  control.min = field.minimum
  control.max = field.maximum
}
$('restart').onclick = () => {
  config.elements.example.value = run.example
  config.elements.scope.value = run.scope
  $('experiment').showModal()
}
config.onsubmit = (e) => {
  e.preventDefault()
  $('experiment').close()
  const options = Object.fromEntries(new FormData(config))
  const url = new URL(location.href)
  if (options.example === 'booking') url.searchParams.delete('example')
  else url.searchParams.set('example', options.example)
  history.replaceState(null, '', url)
  start(options)
}
mode.value = new URLSearchParams(location.search).get('mode') === 'native' ? 'native' : 'wasm'
mode.onchange = () => {
  const url = new URL(location.href)
  url.searchParams.set('mode', mode.value)
  history.replaceState(null, '', url)
  start(run)
  notify('실행 위치를 바꾸고 새 엔진을 열었습니다.')
}
window.addEventListener('pagehide', () => {
  run?.session?.close()
  run = undefined
})
function initial() {
  const example = new URLSearchParams(location.search).get('example')
  start({ example: Object.hasOwn(manifest.modules, example) ? example : 'booking' })
}
window.addEventListener('pageshow', (e) => {
  if (e.persisted) initial()
})
initial()
