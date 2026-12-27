import type { Packet, Write } from './rules.ts'

export type Job = 'start' | 'read' | Write | { status: string }
export type IO = (job: Job) => Promise<Packet>
export type Notify = (version: number) => void

// Worker only. The Go origin supplies the account and grants.
export function transport(notify: Notify): IO {
  async function json(path: string, method = 'GET', body?: Write) {
    let response: Response
    try {
      response = await fetch('/v1/' + path, {
        method, redirect: 'error', cache: 'no-store',
        signal: AbortSignal.timeout(path === 'session' ? 5000 : 4000),
        ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      })
    } catch {
      throw Error('TRANSPORT')
    }
    if (!response.ok) throw Error('HTTP ' + response.status)
    return response.json()
  }
  let stream: EventSource | undefined
  return async job => {
    if (job === 'start') {
      const session = await json('session')
      if (session.protocol !== 'relay.session/1' || !session.permissions.market?.includes('customer'))
        throw Error('FORBIDDEN')
      stream = new EventSource('/v1/changes/stream')
      stream.onmessage = ({ data }) => {
        if (data !== ':alive') notify(JSON.parse(data).market)
      }
    }
    if (!stream) throw Error('FORBIDDEN')
    if (typeof job === 'string') return json('store')
    if ('status' in job) return json('store/operations/' + encodeURIComponent(job.status))
    return 'sku' in job ? json('cart', 'PUT', job) : json('orders', 'POST', job)
  }
}
