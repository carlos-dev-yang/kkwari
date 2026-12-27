import { openView } from './supply/index.mjs'
export function prices() {
  // The sample file and all its labels are public, synthetic data.
  return openView({
    scope: 'review',
    grants: ['sourcing'],
    async perform({ input }, signal) {
      const res = await fetch('./' + encodeURIComponent(input.itemId) + '.json', {
        signal,
        cache: 'no-store',
      })
      if (!res.ok) return { kind: 'failure', code: 'UNAVAILABLE' }
      return new Uint8Array(await res.arrayBuffer())
    },
  })
}
