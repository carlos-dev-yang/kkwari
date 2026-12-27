// The effect identifies a bounded operation. Components never set a request
// URL, actor, parser or credentials. Successful bytes go back through Rust.
import { joinSignals } from '../runtime/operation.mjs'
import { readObservation, KkwariError } from '../runtime/host.mjs'
const get = (path) => ({ method: 'GET', path })
const change = (method, path, body) => ({ method, path, body })
const live = ({ minutes }) => get('/live?minutes=' + minutes)
const routes = Object.freeze({
  'market.read': () => get('/store'),
  'market.history': ({ cursor }) =>
    get(cursor === 'first' ? '/orders' : '/orders?cursor=' + encodeURIComponent(cursor)),
  'market.adjust': (data) => change('PUT', '/cart', data),
  'market.clear': (data) => change('DELETE', '/cart', data),
  'market.order': (data) => change('POST', '/orders', data),
  'market.cancel': ({ orderNumber, ...body }) =>
    change('POST', '/orders/' + encodeURIComponent(orderNumber) + '/cancel', body),
  'market.status': ({ reference }) => get('/store/operations/' + encodeURIComponent(reference)),
  'social.read': () => get('/feed'),
  'social.publish': (data) => change('POST', '/posts', data),
  'social.like': ({ postId, ...body }) =>
    change('PUT', '/posts/' + encodeURIComponent(postId) + '/like', body),
  'social.comment': ({ postId, ...body }) =>
    change('POST', '/posts/' + encodeURIComponent(postId) + '/comments', body),
  'social.delete': ({ postId, ...body }) => change('DELETE', '/posts/' + encodeURIComponent(postId), body),
  'social.status': ({ reference }) => get('/feed/operations/' + encodeURIComponent(reference)),
  'pulse.read': live,
  'pulse.tick': live,
  'pulse.resume': live,
})
const failure = (code) => ({ kind: 'failure', code })
export function folioHttp({ url, headers = {}, actor, core, trace, intercept, denied, request = fetch }) {
  return async ({ action, input }, signal) => {
    if (!Object.hasOwn(routes, action)) throw new KkwariError('FORBIDDEN')
    const { method, path, body } = routes[action](input)
    const start = performance.now()
    const operation = joinSignals(signal, AbortSignal.timeout(4000))
    let res, raw
    try {
      res = await request(url + '/v1' + path, {
        method,
        referrerPolicy: 'same-origin',
        headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: operation.signal,
        redirect: 'error',
        cache: 'no-store',
      })
      if (res.status === 401 || res.status === 403) {
        denied?.('FORBIDDEN')
        return failure('FORBIDDEN')
      }
      raw = await readObservation(res)
    } finally {
      operation.dispose()
    }
    let data
    try {
      data = await core.decode('json', raw)
    } catch {
      return failure('INVALID_RESPONSE')
    }
    trace?.({
      type: 'http',
      actor,
      action,
      method,
      path: path.replace(/operations\/.+$/, 'operations/:id').replace(/\?cursor=.*$/, '?cursor=:id'),
      status: res.status,
      sequence: data?.revision,
      elapsedMs: Math.round(performance.now() - start),
    })
    // Only in-process integration tests can delay/drop a real committed response.
    if (intercept)
      await intercept({ actor, action, input, method, path, status: res.status, data: structuredClone(data) })
    if (res.ok) return { kind: 'fact', api: 1, data }
    if (!data || typeof data !== 'object' || Object.keys(data).length !== 1 || typeof data.code !== 'string')
      return failure('INVALID_RESPONSE')
    return failure(data.code)
  }
}
