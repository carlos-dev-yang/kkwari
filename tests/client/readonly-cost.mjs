// Compare the same JSON data with a controller at another revision if supplied.
// No time threshold in CI. The unit test checks the number of repeat walks.
import { pathToFileURL } from 'node:url'
import { remoteChannel } from '../../runtime/controller.mjs'
const variants = { current: remoteChannel }
if (process.argv[2]) variants.baseline = (await import(pathToFileURL(process.argv[2]))).remoteChannel
const frame = {
  protocol: 'relay.view/1',
  lang: 'ko',
  revision: '1',
  rows: Array.from({ length: 1000 }, (_, id) => ({
    id, totalKrw: 31000, products: [{ sku: 'blue', quantity: 1, lineKrw: 28000 }],
  })),
  columns: [{ name: 'totalKrw', label: '합계', unit: 'KRW' }],
  actions: [{ action: 'market.review', access: 'local' }],
  busy: false,
}
const json = JSON.stringify(frame)
const names = Object.keys(variants)
function measure(count, setup) {
  const samples = Object.fromEntries(names.map((name) => [name, []]))
  for (let pass = 0; pass < 13; pass++) {
    for (const name of pass % 2 ? names.toReversed() : names) {
      global.gc?.()
      const owner = variants[name](JSON.parse(json))
      const frames = setup(owner.controller.getSnapshot(), count)
      const start = performance.now()
      for (const next of frames) owner.update(next)
      const us = ((performance.now() - start) * 1000) / count
      if (pass >= 2) samples[name].push(us)
      owner.end()
    }
  }
  return Object.fromEntries(names.map((name) => [name, +samples[name].sort((a, b) => a - b)[5].toFixed(2)]))
}
console.log({
  node: process.version,
  rows: frame.rows.length,
  bytes: Buffer.byteLength(json),
  rowProtected: Object.fromEntries(names.map((name) => {
    const owner = variants[name](Object.freeze(JSON.parse(json)))
    const protectedRow = Object.isFrozen(owner.controller.getSnapshot().rows[0])
    owner.end()
    return [name, protectedRow]
  })),
  medianUsPerUpdate: {
    fresh: measure(12, (_, length) => Array.from({ length }, () => JSON.parse(json))),
    shallowFrozen: measure(12, (_, length) => Array.from({ length }, () => Object.freeze(JSON.parse(json)))),
    sharedRows: measure(5000, (view, length) => Array.from({ length }, () => ({ ...view }))),
    sharedItems: measure(100, (view, length) => Array.from({ length }, () => ({ ...view, rows: [...view.rows] }))),
  },
})
