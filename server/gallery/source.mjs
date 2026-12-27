// Only a trusted application host has the bearer credential.
import { nodeLink } from '../../node/live-link.mjs'
import { KkwariError } from '../../runtime/host.mjs'
import { openSource } from '../../examples/gallery/source.mjs'
export async function gallerySource({ api, actor, ...options }) {
  if (!Object.hasOwn(api.galleryKeys, actor)) throw new KkwariError('FORBIDDEN')
  return openSource({
    ...options,
    actor,
    root: api.url + '/v1/gallery/',
    link: nodeLink,
    headers: { authorization: 'Bearer ' + api.galleryKeys[actor] },
  })
}
