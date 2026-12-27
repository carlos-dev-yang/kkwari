import test from 'node:test'
import assert from 'node:assert/strict'
import { validate } from '../../node/guard.mjs'
for (const target of ['native', 'wasm']) {
  test(target + ' strict numbered intent before any WS or SSE command', () => {
    const first = {
      protocol: 'relay.stream/2',
      call: 1,
      revision: 'abc.3',
      action: 'gallery.cast',
      input: { sku: 'blue' },
    }
    const raw = JSON.stringify(first)
    const parse = (bytes) => validate('stream.send', bytes, target)
    assert.deepEqual(parse(raw), first)
    const samples = [
      [raw.replace('"call":1', '"call":1,"c\\u0061ll":1'), '$.call'],
      [JSON.stringify({ ...first, protocol: 'relay.stream/1' }), '$.protocol'],
      [JSON.stringify({ ...first, protocol: 'relay.view/1' }), '$.protocol'],
      [JSON.stringify({ ...first, actor: 'curator' }), '$.actor'],
      [JSON.stringify({ ...first, input: { sku: 1 } }), '$.input.sku'],
      [JSON.stringify({ ...first, form: 'false' }), '$.form'],
      ...[false, '1', null, 0, -1, 4294967296, 1.1].map((call) => [
        JSON.stringify({ ...first, call }),
        '$.call',
      ]),
    ]
    for (const [s, path] of samples)
      assert.throws(
        () => parse(s),
        (error) => error.diagnostic?.path === path,
        s,
      )
    assert.throws(() => validate('view.send', raw, target))
  })
}
