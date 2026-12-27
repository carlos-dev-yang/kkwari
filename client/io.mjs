// All application network calls leave the Worker here. Record only
// attempted HTTP calls, stream openings and completed socket sends.
// Never copy account names, query strings, request bodies or credentials.
import { link } from './events.mjs'
import { KkwariError } from '../runtime/host.mjs'
export function browserIO({ origin, notify }) {
  const route = (input) => {
    const u = new URL(input, origin)
    if (u.origin !== origin || !u.pathname.startsWith('/v1/')) throw new KkwariError('FORBIDDEN')
    return u.pathname
      .replace(/\/operations\/.+$/, '/operations/:id')
      .replace(/^\/v1\/(orders|posts)\/[^/]+/, '/v1/$1/:id')
  }
  function request(input, init) {
    const path = route(input)
    notify({ type: 'io', kind: 'http', method: init?.method ?? 'GET', path })
    return fetch(input, init)
  }
  function connect(destination, receiver) {
    const path = route(destination.url),
      method = destination.transport === 'ws' ? 'WS' : 'SSE'
    notify({ type: 'io', kind: 'open', path, method })
    const send = link(destination, receiver)
    if (send)
      return (raw) => {
        send(raw)
        notify({ type: 'io', kind: 'ws', path, method })
      }
  }
  return Object.freeze({ request, connect })
}
