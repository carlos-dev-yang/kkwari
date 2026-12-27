// Black-box expectations. Do not derive these constants from Rust, Go or recordings.
export const prices = Object.freeze({ one: 31000, two: 56000, unit: 28000, fee: 3000 })
export const localActions = ['market.review', 'market.back', 'social.sort', 'pulse.pause']
export const totals = [
  [2, 67],
  [1, 33],
  [0, 0],
]
export const cases = {
  room: ['market', 'pulse', 'social'],
  shop: ['market'],
  feed: ['social'],
  live: ['pulse'],
  vote: ['gallery'],
  shared: ['gallery'],
  host: ['gallery'],
  wall: ['gallery'],
}
export const legacy = /\/(?:facts|view)\/|\/studio\/send|\/api\/dispatch/
export const reports = ['dom', 'vue', 'react']
