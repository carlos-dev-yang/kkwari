import { KkwariError } from '../../runtime/host.mjs'
import { folioHttp } from '../../adapters/folio-http.mjs'

export function rest({ api, actor, core, trace, intercept }) {
  if (actor === 'events' || !Object.hasOwn(api.keys, actor)) throw new KkwariError('FORBIDDEN')
  return folioHttp({
    url: api.url,
    headers: { authorization: 'Bearer ' + api.keys[actor] },
    actor,
    core,
    trace,
    intercept,
  })
}
