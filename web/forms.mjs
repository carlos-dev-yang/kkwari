// A general-purpose HTML binding. Optional copy and choices belong to the
// display. Removing them leaves a usable contract-driven command form.
import { $, node, pretty } from './dom.mjs'
import { publicView } from '../runtime/tools.mjs'
import { exampleName } from './subject.mjs'

const choices = {
  pollId: { open: '공개 투표', club: '회원 투표' },
  candidateId: { blue: '파랑', green: '초록', sand: '모래색' },
}
const labels = {
  vote: exampleName('vote'),
  pollId: '투표',
  candidateId: '후보 색상',
  'vote.select': '후보 선택',
  'vote.submit': '투표 제출',
  'vote.status': '결과 조회',
}
const description = {
  voteLoading: '후보를 조회하고 있습니다.',
  voteSelected: '선택한 후보를 확인해 주세요.',
  voteSending: '투표를 제출하고 있습니다.',
  voteUnknown: '제출 결과를 확인하고 있습니다.',
  voteRecorded: '투표가 반영됐습니다.',
  voteChecking: '결과를 조회하고 있습니다.',
  voteRevoked: '접근 권한이 변경됐습니다.',
  voteFull: '투표 횟수를 모두 사용했습니다.',
  voteUnavailable: '후보를 불러올 수 없습니다.',
}
const label = (k) => (Object.hasOwn(labels, k) ? labels[k] : k)
export function registerModules(select, manifest) {
  const known = new Set([...select.options].map((o) => o.value))
  for (const id of Object.keys(manifest.modules)) {
    if (!known.has(id)) select.append(new Option(label(id) + ' · 계약 기반 입력', id))
  }
}

function control(key, schema, useLabels, prior) {
  const options = useLabels && Object.hasOwn(choices, key) ? choices[key] : null
  const el = node(options ? 'select' : 'input')
  el.name = key
  const boolean = schema.type === 'boolean'
  if (options) {
    for (const [value, caption] of Object.entries(options)) el.append(new Option(caption, value))
  } else if (boolean) el.type = 'checkbox'
  else if (schema.type === 'integer') {
    el.type = 'number'
    el.inputMode = 'numeric'
    el.min = schema.minimum
    el.max = schema.maximum
    el.value = schema.minimum
  } else {
    if (schema.maxLength) el.maxLength = schema.maxLength
    if (schema.pattern) el.pattern = schema.pattern.replace('_-', '_\\-')
  }
  if (prior !== undefined) {
    if (boolean) el.checked = prior
    else el.value = prior
  }
  el.required = !boolean
  const row = node('label', useLabels ? label(key) : key)
  row.append(el)
  return { row, pair: () => [key, boolean ? el.checked : el.value] }
}

export function surface(id, manifest) {
  const panel = $('generated')
  const controls = $('generated-commands')
  const title = $('generated-title')
  const message = $('generated-message')
  const result = $('generated-result')
  const forms = new Map()
  // Local draft values last only until this panel is replaced.
  const drafts = new Map()
  const specs = manifest.commands.filter((c) => c.module === id)
  delete panel.dataset.phase
  title.textContent = exampleName(id)
  message.textContent = '엔진 연결 중'
  result.replaceChildren()
  result.hidden = true
  controls.replaceChildren()
  const entries = (action) => {
    const item = forms.get(action)
    if (!item) return
    if (!item.form.checkValidity()) {
      const detail = item.form.closest('details')
      if (detail) detail.open = true
      item.form.reportValidity()
      return
    }
    const pairs = item.fields.map((field) => field.pair())
    drafts.set(action, new Map(pairs))
    return pairs
  }
  function render(session, view, execute) {
    forms.clear()
    controls.replaceChildren()
    panel.dataset.phase = view.phase
    const offered = specs.filter((s) => view.actions.includes(s.action))
    const { phase, actions, code, userGuidance, ...data } = publicView(view, manifest)
    const ballot = id === 'vote' && data.ballot
    result.replaceChildren()
    if (ballot) {
      const choice = choices.candidateId[ballot.candidateId] ?? ballot.candidateId
      result.append(
        node('strong', choice),
        node('span', '사용 ' + ballot.used + '표 · 남은 횟수 ' + ballot.remaining + '회'),
      )
    } else if (Object.keys(data).length) result.append(node('pre', pretty(data)))
    result.hidden = !result.childElementCount
    message.textContent =
      phase === 'blank'
        ? offered.length
          ? offered[0].description
          : '현재 권한으로 시작할 수 있는 동작이 없습니다.'
        : (description[phase] ?? code ?? phase)
    for (const spec of offered) {
      const { action, inputSchema } = spec
      const form = node('form')
      form.dataset.command = action
      const fields = Object.entries(inputSchema.properties).map(([k, s]) =>
        control(k, s, id === 'vote', drafts.get(action)?.get(k)),
      )
      if (fields.length) {
        const row = node('div')
        row.className = 'generated-fields'
        row.append(...fields.map((f) => f.row))
        form.append(row)
      }
      const button = node('button', label(action))
      button.type = 'submit'
      if (spec.access === 'write' || offered.length === 1) button.className = 'primary'
      if (spec.access === 'write' && ballot)
        button.textContent = result.firstChild.textContent + '에 투표하기'
      form.append(button)
      forms.set(action, { form, fields })
      form.onsubmit = (e) => {
        e.preventDefault()
        const data = entries(action)
        if (data) execute(() => session.dispatchForm(action, data, view))
      }
      if (fields.length && offered.length > 1) {
        const detail = node('details')
        detail.append(node('summary', action === 'vote.select' ? '후보 바꾸기' : label(action)), form)
        controls.append(detail)
      } else controls.append(form)
    }
  }
  return {
    render,
    entries,
    caption: (key) => (id === 'vote' ? (labels[key] ?? description[key]) : undefined),
  }
}
