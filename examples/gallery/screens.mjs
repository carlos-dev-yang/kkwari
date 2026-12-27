// Only this composition root owns the screen lifetime. The engine lifetime
// started before the first mount. Loading another renderer cannot reopen it.
export function screens({ main, owner, send, mount, loaders, observe, changed, signal }) {
  const { controller } = owner
  const picker = document.querySelector('#renderer')
  let cleanup,
    ticket = 0
  function detach() {
    ++ticket
    cleanup?.()
    cleanup = undefined
    main.replaceChildren()
    main.removeAttribute('data-sequence')
    main.removeAttribute('data-remaining')
    main.setAttribute('aria-busy', 'false')
  }
  function message(text) {
    const p = document.createElement('p')
    p.className = 'wait'
    p.textContent = text
    main.replaceChildren(p)
  }
  async function choose(name) {
    detach()
    const turn = ticket
    main.dataset.renderer = name
    if (picker) picker.value = name
    if (name === 'off') {
      main.innerHTML = `<section class="detached">
      <svg viewBox="0 0 56 56" aria-hidden="true"><path d="M4 29h10l5-12 9 23 7-18 4 7h13"/><rect x="4" y="6" width="48" height="44" rx="9"/></svg>
      <h1>화면을 분리했습니다</h1>
      <p></p>
      <div class="targets"><button class="primary" data-mode="react">React 전시</button>
      <button data-mode="vue">Vue 목록</button><button data-mode="dom">DOM 간편</button></div></section>`
      changed(name)
      for (const b of main.querySelectorAll('[data-mode]')) b.onclick = () => choose(b.dataset.mode)
      return
    }
    changed(name)
    try {
      let render = mount
      if (loaders?.[name]) {
        message('화면을 준비하고 있습니다.')
        render = (await loaders[name]()).mount
      }
      if (signal.aborted || turn !== ticket) return
      main.replaceChildren()
      // One render boundary. The screen adapter reports the input it just
      // committed, including a loading/cleared frame on disconnection.
      const present = (view) => {
        if (turn === ticket && !signal.aborted) observe(view)
      }
      cleanup = render({ main, controller, send, present })
    } catch {
      if (signal.aborted || turn !== ticket) return
      detach()
      message('화면을 불러오지 못했습니다. 다른 화면을 선택하거나 다시 열어 주세요.')
    }
  }
  signal.addEventListener('abort', detach, { once: true })
  if (picker) picker.onchange = () => choose(picker.value)
  choose(picker?.value ?? 'default')
}
