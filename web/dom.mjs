export const $ = (id) => document.getElementById(id)
export const pretty = (object) => JSON.stringify(object, null, 2)
export function node(tag, text) {
  const el = document.createElement(tag)
  if (text != null) el.textContent = text
  return el
}
export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const use = document.createElementNS(svg.namespaceURI, 'use')
  use.setAttribute('href', '#' + name)
  svg.setAttribute('aria-hidden', 'true')
  svg.append(use)
  return svg
}
let timeout
export function notify(message) {
  clearTimeout(timeout)
  const toast = $('notification')
  toast.textContent = message
  toast.hidden = false
  timeout = setTimeout(() => {
    toast.hidden = true
  }, 3200)
}
export function snippet(command) {
  const el = node('div')
  el.className = 'snippet'
  const button = node('button')
  button.setAttribute('aria-label', '명령 복사')
  button.type = 'button'
  button.append(icon('copy'))
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(command)
      button.replaceChildren(icon('tick'))
      button.setAttribute('aria-label', '복사 완료')
      setTimeout(() => {
        button.replaceChildren(icon('copy'))
        button.setAttribute('aria-label', '명령 복사')
      }, 1600)
    } catch {
      const range = document.createRange()
      range.selectNodeContents(el.firstChild)
      document.getSelection().removeAllRanges()
      document.getSelection().addRange(range)
    }
  }
  el.append(node('span', command), button)
  return el
}
