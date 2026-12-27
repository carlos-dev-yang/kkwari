// One document, one dedicated Worker. A/B send I/O jobs. BW sends UI intents.
export function remote<Job, Reply, Update>(receive: (update: Update) => void) {
  const worker = new Worker('/assets/worker.js', { type: 'module' })
  let next = 0
  const replies = new Map<number, { resolve: (value: Reply) => void; reject: (e: Error) => void }>()
  worker.onmessage = ({ data }) => {
    if ('update' in data) return receive(data.update)
    const task = replies.get(data.id)!
    replies.delete(data.id)
    if (data.error) task.reject(Error(data.error))
    else task.resolve(data.value)
  }
  function close() {
    worker.terminate()
    for (const task of replies.values()) task.reject(Error('CLOSED'))
    replies.clear()
  }
  worker.onerror = close
  function request(job: Job) {
    return new Promise<Reply>((resolve, reject) => {
      const id = ++next
      replies.set(id, { resolve, reject })
      try { worker.postMessage({ id, job }) }
      catch (e) { replies.delete(id); reject(e) }
    })
  }
  return { request, close }
}

export function serve<Job>(run: (job: Job) => Promise<unknown>) {
  self.onmessage = async ({ data: { id, job } }) => {
    try { self.postMessage({ id, value: await run(job) }) }
    catch (e) { self.postMessage({ id, error: (e as Error).message }) }
  }
}
