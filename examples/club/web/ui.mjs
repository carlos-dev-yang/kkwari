// DOM helpers shared by the four views. Data from other members stays text.
const paths = {
  add: 'M5 12h14M12 5v14',
  less: 'M5 12h14',
  remove: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  next: 'M4 12h16m-7-7 7 7-7 7',
  open: 'M5 19 19 5M7 5h12v12',
  down: 'm5 9 7 7 7-7',
  logout: 'M11 4H4v16h7M9 12h12m-5-5 5 5-5 5',
  eye: 'M2 12Q12-3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  hide: 'M3 3l18 18M5 8l-3 4q6 9 14 6M9 6q7-3 13 6l-3 4m-9-6a3 3 0 0 0 4 4',
  pause: 'M8 5v14m8-14v14',
  play: 'M7 4v16l12-8Z',
  heart: 'M12 21 4 13C-3 5 7 0 12 7c5-7 15-2 8 6Z',
  replies: 'M21 11a9 8 0 0 1-9 8H9l-5 2 1-5a9 8 0 1 1 16-5Z',
  check: 'm4 12 5 5L20 6',
  bag: 'M5 7h14l2 14H3ZM8 9V6a4 4 0 0 1 8 0v3',
}
export function svg(tag, props) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [name, value] of Object.entries(props)) node.setAttribute(name, value)
  return node
}
export function icon(name) {
  const graphic = svg('svg', {
    viewBox: '0 0 24 24', 'aria-hidden': true, width: 20, height: 20, fill: 'none',
    stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
  })
  graphic.append(svg('path', { d: paths[name] }))
  return graphic
}
export function el(tag, cls, ...children) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  node.append(...children)
  return node
}
export function test(node, id) {
  node.dataset.testid = id
  return node
}
export function art(sku) {
  const node = el('span', 'art')
  node.dataset.sku = sku
  node.ariaHidden = 'true'
  return node
}
const format = new Intl.NumberFormat('ko-KR')
export const count = value => format.format(value)
export const won = value => count(value) + '원'
export const stamp = seconds => new Date(seconds * 1000).toLocaleString('ko-KR', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
})

// A retained handler never switches from its original offer to a newer one.
export function bind(button, run) {
  function click(event) {
    if (!button.disabled && button.isConnected && button.onclick === click) run(event)
  }
  button.disabled = !run
  button.onclick = run ? click : null
  return button
}
export function bindForm(form, submit, run) {
  submit.disabled = !run
  form.onsubmit = function send(event) {
    event.preventDefault()
    if (form.isConnected && form.onsubmit === send && !submit.disabled) run()
  }
}
export function button(id, cls, label, run, glyph) {
  const node = test(el('button', cls), id)
  node.type = 'button'
  if (glyph) {
    node.ariaLabel = label
    node.append(icon(glyph))
  } else node.append(label)
  return bind(node, run)
}

// Strip drafts and listeners even when a detached DOM node is retained.
export function clear(root) {
  for (const node of root.querySelectorAll('*')) {
    node.onclick = node.onsubmit = node.onchange = node.oninput = node.oncancel = null
    if (node.matches('button, input, select, textarea')) node.disabled = true
    if (node.matches('input, select, textarea, option')) node.value = ''
    if (node.matches('form')) node.removeAttribute('name')
    if (node.matches('dialog[open]')) node.close()
    for (const key of Object.keys(node.dataset)) delete node.dataset[key]
    node.removeAttribute('aria-label')
    node.textContent = ''
  }
  root.replaceChildren()
}

// A command may disable its button for a frame. Restore it only if the
// visitor hasn't moved focus elsewhere in the meantime.
const pendingFocus = new WeakMap()
export function swap(root, ...nodes) {
  const active = document.activeElement
  const focus = root.contains(active) ? active.dataset.testid : active === document.body && pendingFocus.get(root)
  pendingFocus.delete(root)
  clear(root)
  root.append(...nodes)
  if (focus) {
    const next = [...root.querySelectorAll('[data-testid]')].find(node => node.dataset.testid === focus)
    if (next?.disabled) pendingFocus.set(root, focus)
    else next?.focus({ preventScroll: true })
  }
}

const issues = {
  STALE_RESOURCE: '이 요청으로는 저장할 수 없습니다. 최신 내용을 다시 확인하세요.',
  STALE_VIEW: '표시된 내용이 바뀌었습니다. 다시 확인해 주세요.',
  INVALID_INPUT: '입력한 내용을 확인해 주세요.',
  INVALID_ENUM: '목록에서 값을 선택해 주세요.',
  INVALID_FORMAT: '입력 형식을 확인해 주세요.',
  INVALID_TYPE: '입력 형식을 확인해 주세요.',
  OUT_OF_RANGE: '입력한 값이나 글자 수가 허용 범위를 벗어났습니다.',
  NOT_ALLOWED: '지금은 이 동작을 할 수 없습니다.',
  NOT_FOUND: '이 항목을 찾을 수 없습니다.',
  TRANSPORT: '응답을 받지 못했습니다.',
  INVALID_RESPONSE: '응답을 확인할 수 없습니다.',
  BUSY: '처리 중입니다.',
  RATE_LIMITED: '잠시 후 다시 시도하세요.',
  UNAVAILABLE: '잠시 후 다시 확인하세요.',
  DISCONNECTED: '연결이 끊어졌습니다.',
  RECONNECTING: '다시 연결하고 있습니다.',
  RESULT_UNKNOWN: '처리 결과를 확인하지 못했습니다.',
}
const problem = code => issues[code] ?? '요청을 처리할 수 없습니다.'

// Only this flow paints the section. The exact action shown to the user
// travels with the input, including when a dialog delays confirmation.
export function mount(root, app, key, setup, options) {
  // A retained action belongs to this panel. Drafts and accepted writes
  // stay with the signed-in document when another panel replaces it.
  const reader = app.flows[key].attach()
  const body = el('div', 'area')
  const message = test(el('div', 'notice'), key + '-message')
  const link = test(el('p', 'link-state'), key + '-connection')
  link.setAttribute('role', 'status')
  message.setAttribute('role', 'status')
  root.append(link, message, body)
  let disposed = false, draw, dialog, pinned

  // Channel health is descriptive only. Never infer a fresh row, permission
  // or delivery result from a connection event.
  function showLink() {
    let text = ''
    if (root.dataset.connection === 'reconnecting') text = '다시 연결 중입니다.'
    if (root.dataset.connection === 'delayed') text = '정보 갱신이 지연되고 있습니다.'
    if (text && root.hasAttribute('data-sequence')) text += ' 마지막으로 받은 값을 표시합니다.'
    if (link.textContent !== text) link.textContent = text
  }
  const stopLink = app.connection.watch(status => {
    if (disposed || root.dataset.connection === status?.[key]) return
    if (status?.[key]) root.dataset.connection = status[key]
    else delete root.dataset.connection
    showLink()
  })

  function tell(text, retry) {
    clear(message)
    if (text) message.append(text)
    if (retry) message.append(retry)
  }
  function dismiss() {
    if (!dialog) return
    dialog.close()
    clear(dialog)
    dialog.remove()
    dialog = pinned = undefined
  }
  function render(frame) {
    if (disposed) return
    if (pinned && pinned !== frame) dismiss()
    if (!frame?.revision) {
      clear(body)
      draw = undefined
      delete root.dataset.sequence
      showLink()
      tell(frame?.code ? problem(frame.code) : '')
      return
    }
    const { row, recovery, refresh } = frame
    if (row) root.dataset.sequence = row.sequence
    else delete root.dataset.sequence
    showLink()
    root.setAttribute('aria-busy', String(frame.busy))
    function run(action, input, done) {
      if (!action) return
      return async () => {
        if (disposed || reader.getSnapshot() !== frame) return
        try {
          const receipt = await action(typeof input === 'function' ? input() : input)
          // Drafts may outlive this panel. Confirmation belongs to the
          // submission, including when another panel requests recovery.
          if (done && await app.confirmed(receipt)) done()
        } catch (error) {
          if (!disposed && reader.getSnapshot() === frame) tell(problem(error.code))
        }
      }
    }
    function confirm(action, input, id, question, label) {
      const submit = run(action, input)
      if (!submit) return
      return () => {
        if (disposed || dialog || reader.getSnapshot() !== frame) return
        pinned = frame
        const no = button('dismiss', 'secondary', '돌아가기', dismiss)
        const yes = button(id, 'danger', label, () => { dismiss(); submit() })
        dialog = el('dialog', '', el('h3', '', question), el('div', 'pair', no, yes))
        dialog.ariaLabel = question
        dialog.oncancel = dismiss
        root.append(dialog)
        dialog.showModal()
        no.focus()
      }
    }
    if (recovery) {
      tell('저장 여부를 확인하지 못했습니다.', button(recovery.action.replace('.', '-'), 'text', '결과 확인', run(recovery)))
    } else if (frame.code) {
      const text = frame.code === 'RECONNECTING' ? '' : problem(frame.code)
      tell(text, refresh && button(key + '-retry', 'text', '다시 불러오기', run(refresh)))
    } else tell()
    if (!row) {
      clear(body)
      draw = undefined
      if (!frame.code) tell('불러오는 중입니다.')
      return
    }
    draw ??= setup(body, options)
    draw({ ...frame, run, confirm })
  }
  reader.watch(render)
  return () => {
    if (disposed) return
    disposed = true
    reader.detach()
    stopLink()
    dismiss()
    draw = undefined
    clear(root)
    root.removeAttribute('aria-busy')
    delete root.dataset.sequence
    delete root.dataset.connection
    root.remove()
  }
}
