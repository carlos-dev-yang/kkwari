// Only the test summary is replaced. A second renderer on the real room
// controller can hold its own reads while the shipped shop popup comes and goes.
export function mount({ main, controller }) {
  const jobs = []
  const initial = controller.getSnapshot().shop
  globalThis.historyProbe = {
    begin() {
      const life = new AbortController()
      const result = controller.query.orderHistory(undefined, { signal: life.signal })
        .then((page) => [page.remaining, page.entries[0]?.orderNumber], (e) => e.code)
      return jobs.push({ result, life }) - 1
    },
    cancel(i) { jobs[i].life.abort() },
    result(i) { return jobs[i].result },
    unchanged() { return controller.getSnapshot().shop === initial },
    actions() { return controller.getSnapshot().shop?.actions.map((a) => a.action) },
  }
  main.textContent = '추가 주문 조회 화면'
  return () => {
    for (const job of jobs) job.life.abort()
  }
}
