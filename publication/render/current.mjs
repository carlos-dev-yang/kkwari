// Optional enhancement. The form itself works with scripting disabled.
import { receiveResult } from './receive.mjs'
import { display } from './format.mjs'

const form = document.querySelector('[data-current]')
const output = document.getElementById('current-result')
const ko = document.documentElement.lang === 'ko'
let pending
function invalidate() {
  pending?.abort()
  pending = undefined
  output.replaceChildren()
  form.removeAttribute('aria-busy')
}
form.addEventListener('input', invalidate)
window.addEventListener('pagehide', invalidate)
form.addEventListener('submit', (event) => {
  if (!globalThis.crypto?.subtle) return
  event.preventDefault()
  const result = lookup()
  if (event.agentInvoked === true && typeof event.respondWith === 'function') event.respondWith(result)
})
// Only opt into the experimental API when supported. The initial response
// stays ordinary HTML and the browser derives the tool inputs from the form.
if (
  navigator.modelContext &&
  globalThis.crypto?.subtle &&
  globalThis.SubmitEvent &&
  'agentInvoked' in SubmitEvent.prototype
)
  enableTool()
function enableTool() {
  // A deferred module can arrive while someone is typing. Never detach a
  // focused form. Tab between inputs settles before the next focus check.
  if (form.matches(':focus-within')) {
    form.addEventListener('focusout', () => setTimeout(enableTool, 0), { once: true })
    return
  }
  const { parentNode, nextSibling } = form
  if (!parentNode) return
  // Browsers can validate after *each* attribute of a connected form.
  // Keep the same element, listeners and values, and connect it fully declared.
  form.remove()
  form.setAttribute('tooldescription', form.dataset.estimate)
  form.setAttribute('toolname', 'estimate_print')
  parentNode.insertBefore(form, nextSibling)
}
async function lookup() {
  invalidate()
  const controller = new AbortController()
  pending = controller
  form.setAttribute('aria-busy', 'true')
  output.textContent = ko ? '조회 중…' : 'Checking…'
  try {
    const body = new URLSearchParams(new FormData(form))
    const response = await fetch(form.action, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body,
      signal: controller.signal,
      cache: 'no-store',
      redirect: 'error',
    })
    const canonical = document.querySelector('link[rel=canonical]').href
    const url = new URL(form.getAttribute('action'), canonical)
    const doc = await receiveResult(response, url.href, form.dataset.current)
    if (pending !== controller) return { error: 'SUPERSEDED' }
    if (
      doc.lang !== document.documentElement.lang ||
      doc.rows.length !== 1 ||
      [...body].some(([key, value]) => String(doc.rows[0][key]) !== value)
    )
      throw Error('unexpected document')
    const heading = document.createElement('h3')
    heading.textContent = doc.title
    const list = document.createElement('dl')
    for (const { name, label, unit } of doc.columns) {
      const line = document.createElement('div')
      const dt = document.createElement('dt'),
        dd = document.createElement('dd')
      line.dataset.field = name
      dt.textContent = label
      dd.textContent = display(doc.lang, unit, doc.rows[0][name])
      line.append(dt, dd)
      list.append(line)
    }
    const summary = document.createElement('p')
    summary.textContent = doc.summary
    output.replaceChildren(heading, list, summary)
    return doc
  } catch (error) {
    if (pending !== controller) return { error: 'SUPERSEDED' }
    if (error?.code === 'DOCUMENT_CHANGED') {
      output.textContent = ko
        ? '조회 형식이 변경되었습니다. 페이지를 새로고침해 주세요.'
        : 'The estimate format changed. Reload this page.'
      return { error: 'DOCUMENT_CHANGED' }
    }
    output.textContent = ko
      ? '현재 견적을 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.'
      : 'The current estimate is unavailable. Try again later.'
    return { error: 'UNAVAILABLE' }
  } finally {
    if (pending === controller) {
      form.removeAttribute('aria-busy')
      pending = undefined
    }
  }
}
