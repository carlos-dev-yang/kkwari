import { $, node, icon, pretty, snippet } from './dom.mjs'
import { postJSON } from '../runtime/host.mjs'
import { FORMAT, MAX_FRAMES } from '../runtime/trace.mjs'
import { toolName, toolAdapter } from '../runtime/tools.mjs'
import { quoteInput } from './screen.mjs'

const caption = {
  'engine.open': '엔진 연결',
  'workshop.read': '워크숍 조회',
  'reservation.prepare': '제안 생성 요청',
  'reservation.confirm': '예약 확정 요청',
  'reservation.decline': '거절 요청',
  'reservation.status': '결과 조회',
  'edition.quote': '견적 계산',
  'edition.undo': '직전 견적 복원',
  quoted: '견적 계산 완료',
  ready: '예약 제안 가능',
  soldOut: '예약 마감',
  preparing: '제안 준비 중',
  awaitingConfirmation: '승인 대기',
  recoveringProposal: '응답 유실 · 제안 조회',
  submitting: '확정 요청 중',
  declining: '거절 요청 중',
  outcomeUnknown: '응답 유실 · 결과 조회',
  confirmed: '예약 확정',
  conflict: '다른 사용자 선점',
  closed: '제안 종료',
  revoked: '권한 만료',
  unavailable: '조회 실패',
  loading: '조회 중',
}

const tabs = [...document.querySelectorAll('[role=tab]')]
function clearResponse() {
  $('tools-tab').removeAttribute('data-unread')
  $('tools-tab').removeAttribute('aria-label')
}
function activate(chosen) {
  if (chosen.id === 'tools-tab') clearResponse()
  for (const tab of tabs) {
    const selected = tab === chosen
    tab.setAttribute('aria-selected', String(selected))
    tab.tabIndex = selected ? 0 : -1
    $(tab.getAttribute('aria-controls')).hidden = !selected
  }
  if (chosen === tabs[0]) scrollEvents()
}
tabs.forEach((tab, i) => {
  tab.onclick = () => activate(tab)
  tab.onkeydown = (e) => {
    const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 }[e.key]
    if (next === undefined) return
    e.preventDefault()
    const chosen = tabs[(next + tabs.length) % tabs.length]
    activate(chosen)
    chosen.focus()
  }
})
function scrollEvents() {
  $('events').scrollTop = $('events').scrollHeight
}

function line(title, description, entry) {
  const item = node('li')
  const button = node('button')
  button.className = 'event'
  button.title = '이벤트 상세 보기'
  const time = new Date().toLocaleTimeString('ko-KR', {
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  button.append(node('code', title), node('time', time), node('span', description))
  button.onclick = () => {
    $('detail-title').textContent = title
    $('detail-json').textContent = pretty(entry)
    $('detail').showModal()
  }
  item.append(button)
  $('timeline').append(item)
  scrollEvents()
}

function matrix(results) {
  const rows = [
    ['web', '웹'],
    ['cli', 'CLI'],
    ['ai', 'AI 도구'],
  ].map(([key, title]) => {
    const tr = node('tr')
    const header = node('th', title)
    header.scope = 'row'
    tr.append(header)
    for (const target of ['native', 'wasm']) {
      const match = results.find((r) => r.target === target && r.channel === key)
      const td = node('td')
      td.dataset.ok = String(match.ok)
      td.append(icon(match.ok ? 'tick' : 'x'), match.ok ? '일치' : '불일치')
      tr.append(td)
    }
    return tr
  })
  $('matrix').replaceChildren(...rows)
}

async function compare(trace) {
  const dialog = $('comparison')
  const title = $('verdict')
  const frames = trace.frames
  const heading = title.parentElement
  heading.querySelector('svg').hidden = true
  heading.dataset.ok = 'true'
  title.textContent = '비교 중'
  $('matrix').replaceChildren()
  $('difference').hidden = true
  $('numbers').textContent =
    '입력 ' +
    frames.filter((f) => f.event.type === 'dispatch').length +
    '회    ·    상태 ' +
    frames.length +
    '단계    ·    API ' +
    frames.filter((f) => f.effect).length +
    '회'
  $('outcome').textContent = frames.at(-1).view.phase
  $('download').onclick = () => {
    const url = URL.createObjectURL(new Blob([pretty(trace)], { type: 'application/json' }))
    const a = node('a')
    a.href = url
    a.download = 'kkwari-trace.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  $('replay').replaceChildren(snippet('./kkwari replay kkwari-trace.json'))
  dialog.showModal()
  const life = new AbortController()
  dialog.addEventListener('close', () => life.abort(), { once: true })
  try {
    const { ok, results } = await postJSON('/lab/compare', trace, life.signal)
    if (life.signal.aborted) return
    matrix(results)
    heading.querySelector('svg').hidden = false
    heading.dataset.ok = String(ok)
    heading.querySelector('use').setAttribute('href', ok ? '#checked' : '#x')
    title.textContent = ok ? '6개 경로 일치' : '실행 결과가 다릅니다'
    if (!ok) {
      $('difference').hidden = false
      $('difference').textContent = pretty(results.find((r) => !r.ok))
    }
  } catch {
    if (!life.signal.aborted) title.textContent = '비교 실패 · CLI에서 다시 확인해 주세요.'
  }
}

export function inspector({ manifest, profile, example, scope, execute, custom }) {
  const trace = { format: FORMAT, frames: [] }
  const edition = example === 'edition'
  const commands = manifest.commands.filter((c) => c.module === example)
  const local = commands.every((c) => c.access === 'local')
  const restricted = { ...manifest, commands }
  $('timeline').replaceChildren()
  $('snapshot').textContent = ''
  $('tool-result').hidden = true
  $('compare').disabled = true
  $('compare').onclick = () => compare(trace)
  $('invoke').disabled = true
  $('drop').checked = false
  $('compete').checked = false
  clearResponse()
  const writes = commands.some((c) => c.access === 'write' && c.scopes.includes(scope))
  $('faults').hidden = !writes
  $('local').hidden = writes
  $('compete').closest('label').hidden = !commands.some(
    (c) => c.access === 'write' && c.scopes.includes(scope) && c.action !== 'reservation.prepare',
  )
  $('local').textContent = edition
    ? '외부 API를 호출하지 않습니다. 같은 실행에서 여러 견적을 계산한 뒤 직전 견적으로 돌아갈 수 있습니다.'
    : local
      ? '외부 API를 호출하지 않습니다.'
      : '현재 권한으로는 쓰기 동작을 실행할 수 없습니다.'
  $('competition-label').textContent = example === 'vote' ? '다른 기기에서 한도 소진' : '다른 사용자 선점'
  $('commands').replaceChildren(
    ...[
      custom
        ? './kkwari check ' + example
        : edition
          ? './kkwari replay print-quote'
          : './kkwari replay lost-reply',
      './kkwari verify',
      './kkwari local ' + example + ' mcp',
    ].map(snippet),
  )
  activate(tabs[0])
  let tools
  return {
    trace,
    observe(entry) {
      // Diagnostics may be truncated. The running engine is never blocked.
      if (trace.frames.length < MAX_FRAMES) trace.frames.push(entry)
      else trace.truncated = true
      const { view, effect, event } = entry
      const label =
        effect?.action ??
        (event.type === 'open' ? 'engine.open' : event.type === 'dispatch' ? event.action : view.phase)
      if (view.phase === 'outcomeUnknown' || view.phase === 'recoveringProposal') {
        line(view.phase, caption[view.phase], entry)
      }
      const description =
        label === 'ready' && !view.actions.includes('reservation.prepare')
          ? '조회 가능'
          : (custom?.caption(label) ??
            caption[label] ??
            commands.find((c) => c.action === label)?.description ??
            (view.actions.length ? '다음 동작 ' + view.actions.length + '개' : '처리 완료'))
      line(label, description, entry)
      if ($('timeline').childElementCount > MAX_FRAMES) $('timeline').firstChild.remove()
    },
    render(session, view) {
      $('snapshot').textContent = pretty(view)
      if (!tools) {
        tools = toolAdapter(session, restricted, scope === 'public' ? 'public' : 'propose', profile)
        const entries = tools.list().tools.map((tool) => {
          const row = node('details')
          row.append(
            node('summary', tool.name),
            node('p', tool.description),
            node('pre', pretty(tool.inputSchema)),
          )
          return row
        })
        if (!entries.length) entries.push(node('p', '현재 권한으로 사용할 수 있는 도구가 없습니다.'))
        $('tool-list').replaceChildren(...entries)
      }
      const prepare = view.actions.includes('reservation.prepare')
      const command = custom
        ? commands.find(
            (c) =>
              view.actions.includes(c.action) &&
              tools.list().tools.some((t) => t.name === toolName(c.action)),
          )?.action
        : edition
          ? 'edition.quote'
          : prepare
            ? 'reservation.prepare'
            : view.actions.includes('reservation.status')
              ? 'reservation.status'
              : 'workshop.read'
      const invoke = $('invoke')
      invoke.querySelector('span').textContent = custom
        ? command === 'vote.select'
          ? 'AI 도구로 후보 조회'
          : 'AI 도구로 실행'
        : edition
          ? 'AI 도구로 견적 계산'
          : prepare
            ? 'AI 도구로 제안 만들기'
            : 'AI 도구로 조회하기'
      invoke.disabled = !view.actions.includes(command)
      invoke.onclick = () =>
        execute(async () => {
          if (edition && !$('estimate').reportValidity()) return
          const args = custom
            ? custom.entries(command)
            : edition
              ? quoteInput()
              : {
                  workshopId: view.workshop?.workshopId ?? $('reservation').dataset.workshop,
                  ...(prepare ? { quantity: 1 } : {}),
                }
          if (!args) return
          const call = edition || custom ? tools.callForm : tools.call
          const result = await call({ name: toolName(command), arguments: args }, view)
          const output = $('tool-result')
          output.textContent = pretty(result.structuredContent)
          output.hidden = false
          $('tool-list').before(output)
          if ($('tools').hidden) {
            $('tools-tab').dataset.unread = 'true'
            $('tools-tab').setAttribute('aria-label', 'AI 도구 · 새 응답')
          }
        })
    },
  }
}
