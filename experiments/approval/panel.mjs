// A small reference written after the study. Supply app.flows.market.
// approve(totalKrw) owns the dialog. The app owns any admitted write.
export function mount(market, root, approve) {
  const output = root.querySelector('output')
  const button = root.querySelector('button')
  const screen = market.attach()
  screen.watch(frame => {
    const total = frame?.row?.totalKrw
    const order = frame?.actions.order
    output.value = total ?? '—'
    button.disabled = !order
    button.onclick = !order ? null : async () => {
      // Do not open a dialog for a handler retained by a retired screen.
      if (screen.getSnapshot()?.actions.order !== order) return
      try {
        if (await approve(total)) await order()
      } catch (error) {
        if (error?.code !== 'STALE_VIEW') console.error(error)
      }
    }
  })
  return screen.detach
}
