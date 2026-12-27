// Inspect the public projection of this run. Credentials and internal events
// belong to the transport and are never part of the rendered document.
export function mount(el, { store }) {
  const label = document.createElement('h1')
  label.textContent = '공개 결과'
  const pre = document.createElement('pre')
  function refresh() {
    const { stamp, ...result } = store.getSnapshot()
    pre.dataset.revision = stamp.revision
    pre.textContent = JSON.stringify(result, null, 2)
  }
  const note = document.createElement('p')
  note.textContent = '같은 URL에서 Accept: application/json을 요청하면 엔진 결과와 다음 명령을 받습니다.'
  el.replaceChildren(label, note, pre)
  refresh()
  return store.subscribe(refresh)
}
