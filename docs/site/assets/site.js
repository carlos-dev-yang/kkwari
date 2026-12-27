// Reading the site and locating bundled files need no JavaScript or server.
(() => {
  const root = document.documentElement
  // A file: link can open the contents of an archive in WebKit. Keep the
  // path as plain text unless the page has a web origin.
  if (/^https?:$/.test(location.protocol)) {
    for (const file of document.querySelectorAll('.bundle-file')) {
      file.replaceWith(file.querySelector('template').content)
    }
  }

  const language = document.querySelector('.language')
  const translation = language.getAttribute('href')
  function keepSection() {
    const hash = location.hash
    language.setAttribute('href', translation + (hash && document.getElementById(hash.slice(1)) ? hash : ''))
  }
  keepSection()
  window.addEventListener('hashchange', keepSection)
  // A keyboard user can activate this link before the queued hashchange event.
  language.addEventListener('click', keepSection)

  const themeButton = document.querySelector('.theme')
  const system = matchMedia('(prefers-color-scheme: dark)')
  function theme(mode) {
    root.dataset.theme = mode
    themeButton.setAttribute('aria-pressed', String(mode === 'dark'))
  }
  let preference
  try { preference = localStorage.getItem('kkwari.site.theme') } catch { /* Storage can be unavailable for local files. */ }
  const fromSystem = () => theme(system.matches ? 'dark' : 'light')
  if (preference === 'light' || preference === 'dark') theme(preference)
  else fromSystem()
  system.addEventListener('change', () => { if (!preference) fromSystem() })
  themeButton.hidden = false
  themeButton.addEventListener('click', () => {
    preference = root.dataset.theme === 'light' ? 'dark' : 'light'
    theme(preference)
    try { localStorage.setItem('kkwari.site.theme', preference) } catch { /* The toggle still works on this page. */ }
  })

  const status = document.querySelector('.feedback')
  let activeCopy
  function dismiss(event) {
    if (!activeCopy) return
    clearTimeout(activeCopy.timer)
    // A native Copy event still needs its selection for the browser's default action.
    if (event?.type !== 'copy') activeCopy.unselect?.()
    activeCopy.button.classList.remove('copied')
    status.textContent = ''
    status.classList.remove('recovery', 'above')
    activeCopy = undefined
  }
  function selectCode(code) {
    try {
      const selection = window.getSelection()
      if (!selection) return
      const range = document.createRange()
      range.selectNodeContents(code)
      selection.removeAllRanges()
      selection.addRange(range)
      // A browser may ignore the selection without raising an exception.
      if (selection.rangeCount !== 1 || !code.contains(selection.anchorNode) ||
          !code.contains(selection.focusNode) || selection.toString() !== code.textContent) return
      return () => {
        if (selection.rangeCount === 1 && selection.getRangeAt(0) === range) selection.removeAllRanges()
      }
    } catch { /* Manual selection may still be possible. */ }
  }
  window.addEventListener('pagehide', dismiss)
  // A new copy can start after a fragment navigation but before its hashchange event.
  window.addEventListener('hashchange', () => {
    if (activeCopy && activeCopy.url !== location.href) dismiss()
  })
  document.addEventListener('copy', dismiss)
  document.addEventListener('keydown', event => { if (event.key === 'Escape' || event.key === 'Tab') dismiss() })
  // Do not collapse an inline hint on focusin. That can move the target between press and release.
  document.addEventListener('click', dismiss, true)
  for (const button of document.querySelectorAll('.copy-button')) {
    const block = button.closest('.install-command, .snippet')
    const code = block?.querySelector('code')
    if (!status || !code?.textContent.trim()) continue
    const bar = button.closest('.snippet-bar')
    button.hidden = false
    button.addEventListener('click', async () => {
      const request = { button, url: location.href }
      activeCopy = request
      // Put the empty live region next to the source before announcing the result.
      if (bar) {
        if (button.previousElementSibling !== status) button.before(status)
      } else if (block.nextElementSibling !== status) block.after(status)
      let copied = false
      try {
        await navigator.clipboard.writeText(code.textContent)
        copied = true
      } catch { /* Clipboard access may be absent or denied. */ }
      // A later press, navigation or dismissal supersedes even a pending permission prompt.
      if (activeCopy !== request) return
      if (request.url !== location.href) return dismiss()
      if (copied) {
        button.classList.add('copied')
        status.textContent = button.dataset.copied ?? ''
        if (!bar && button.getBoundingClientRect().bottom > innerHeight / 2) status.classList.add('above')
        request.timer = setTimeout(dismiss, 3500)
      } else {
        // Keep recovery inline until dismissed, so it never covers the selected text.
        status.classList.add('recovery')
        request.unselect = selectCode(code)
        status.textContent = (request.unselect ? status.dataset.selected : status.dataset.unavailable) ?? ''
      }
      if (status.textContent) status.scrollIntoView({ block: 'nearest' })
    })
  }

  const contents = document.querySelector('.contents details')
  if (!contents) return
  const compact = matchMedia('(max-width: 57rem)')
  const resize = () => { contents.open = !compact.matches }
  resize()
  compact.addEventListener('change', resize)
  const links = [...contents.querySelectorAll('li a')]
  const titles = links.map(a => document.getElementById(a.hash.slice(1)))
  for (const a of links) a.addEventListener('click', () => {
    if (compact.matches) contents.open = false
  })
  let pending = false
  function highlight() {
    pending = false
    const top = innerHeight * .24
    const requested = titles.findIndex(t => '#' + t.id === location.hash)
    const inView = requested >= 0 && titles[requested].getBoundingClientRect()
    const visible = titles.findLastIndex(t => t.getBoundingClientRect().top <= top)
    // A short final section cannot scroll all the way to the top.
    const atEnd = scrollY + innerHeight >= root.scrollHeight - 2
    const targeted = inView && inView.top >= 0 && inView.top < (atEnd ? innerHeight : top)
    const active = targeted ? requested : atEnd ? titles.length - 1 : Math.max(visible, 0)
    links.forEach((a, i) => {
      if (i === active) a.setAttribute('aria-current', 'location')
      else a.removeAttribute('aria-current')
    })
  }
  function schedule() {
    if (!pending) {
      pending = true
      requestAnimationFrame(highlight)
    }
  }
  highlight()
  for (const event of ['scroll', 'resize', 'hashchange']) window.addEventListener(event, schedule, { passive: true })
})()
