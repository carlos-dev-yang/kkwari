// Reconcile controls by action, not by frame. While an operation is pending
// its old controls are display-only. A new offer gets a new submit closure.
// Removed offers (including revoked and expired sessions) leave no cached DOM.
function control(offer) {
  const form = document.createElement('form')
  form.dataset.action = offer.action
  for (const [key, schema] of Object.entries(offer.inputSchema.properties)) {
    const label = document.createElement('label')
    label.textContent = schema.title ?? key
    const field = document.createElement('input')
    field.name = key
    field.required = offer.inputSchema.required.includes(key)
    if (schema.type === 'integer') {
      field.inputMode = 'numeric'
      field.type = 'number'
      field.min = schema.minimum
      field.max = schema.maximum
    }
    label.append(field)
    form.append(label)
  }
  const button = document.createElement('button')
  button.textContent = offer.inputSchema.title ?? offer.description
  button.title = offer.description
  const reset = document.createElement('button')
  reset.type = 'reset'
  reset.textContent = '입력 취소'
  reset.hidden = true
  form.append(button, reset)
  return form
}

function lock(form, value) {
  for (const el of form.elements) el.disabled = value
}

const notices = {
  STALE_RESOURCE: '가격표가 바뀌었습니다. 다시 조회해 주세요.',
  FORBIDDEN: '접근 권한이 변경되었습니다. 다시 열어 주세요.',
  EXPIRED: '연결 시간이 만료되었습니다. 새로고침해 주세요.',
  DISCONNECTED: '연결이 끊겼습니다. 다시 열어 주세요.',
  UNAVAILABLE: '조회할 수 없습니다. 조건을 확인해 주세요.',
  NOT_FOUND: '일치하는 기록을 찾을 수 없습니다.',
  TRANSPORT: '서버 응답이 없습니다. 처리 결과를 확인해 주세요.',
}

export function actions(root, controller, message) {
  const view = controller.getSnapshot()
  root.setAttribute('aria-busy', String(view.busy))
  const previous = new Map([...root.children].map((form) => [form.dataset.action, form]))
  if (view.busy) {
    for (const form of previous.values()) lock(form, true)
    message.textContent = view.rows.length
      ? '처리 중입니다. 아래 결과는 마지막으로 확인한 값입니다.'
      : '처리 중입니다.'
    return
  }
  const status = view.code ? (notices[view.code] ?? '처리 결과를 확인해 주세요. ' + view.code) : ''
  message.textContent = status
  for (const [key, form] of previous) {
    if (!view.actions.some((a) => a.action === key)) form.remove()
  }
  for (const [i, offer] of view.actions.entries()) {
    const form = previous.get(offer.action) ?? control(offer)
    if (root.children[i] !== form) root.insertBefore(form, root.children[i] ?? null)
    const reset = form.querySelector('[type=reset]')
    const inputs = [...form.querySelectorAll('input')]
    lock(form, false)
    reset.hidden = true
    for (const field of inputs) {
      const saved = offer.access === 'read' ? field.value : ''
      field.value = field.defaultValue = view.rows[0]?.[field.name] ?? saved
    }
    function editing(dirty) {
      reset.hidden = !dirty
      for (const other of root.children) if (other !== form) lock(other, dirty)
      message.textContent = dirty ? '입력 중입니다. 아래 결과는 마지막으로 실행한 값입니다.' : status
    }
    form.oninput = () => editing(inputs.some((field) => field.value !== field.defaultValue))
    form.onreset = () => editing(false)
    form.onsubmit = async (event) => {
      event.preventDefault()
      if (controller.getSnapshot() !== view) return
      const data = new FormData(form)
      lock(form, true)
      try {
        const result = await controller.send(offer, data)
        if (!result.code && offer.access === 'write' && controller.isCurrent(result)) {
          message.textContent = '변경을 저장했습니다.'
        }
      } catch (e) {
        if (controller.getSnapshot() === view) {
          lock(form, false)
          message.textContent = '입력과 현재 상태를 확인해 주세요. ' + (e.path ?? e.code)
        }
      }
    }
  }
}
