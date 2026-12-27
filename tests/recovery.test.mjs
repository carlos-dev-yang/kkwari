import test from 'node:test'
import assert from 'node:assert/strict'
import { recoveryFor, trackReceipts, confirmed } from '../adapters/recovery.mjs'

test('only one current, unambiguous, input-free recovery read can be shown', () => {
  const guidance = recoveryFor(['market.status', 'social.status'])
  const read = (action) => ({ action, access: 'read', inputSchema: { required: [] } })
  const cart = read('market.read'),
    receipt = read('market.status'),
    post = read('social.status')
  const write = { ...receipt, access: 'write' }
  const check = (actions, busy = false, code = 'TRANSPORT') => guidance({ actions, busy, code })
  assert.deepEqual(check([cart]), { confirming: false, retry: cart })
  assert.equal(check([write]).retry, undefined)
  assert.equal(check([cart, receipt]).retry, receipt)
  assert.equal(check([cart, receipt], true).retry, undefined)
  assert.equal(check([cart, receipt], false, '').retry, undefined)
  assert.equal(check([receipt, post]).retry, undefined)
  assert.equal(check([cart, read('social.read')]).retry, undefined)
  assert.equal(check([{ ...receipt, inputSchema: { required: ['id'] } }]).retry, undefined)
  for (const schema of [undefined, {}, { required: '' }, { required: null }]) {
    const item = { ...receipt, inputSchema: schema }
    assert.equal(check([item]).retry, undefined)
  }
})

test('only the matching status receipt at this owner completes feedback, without holding a reader', async () => {
  const status = { action: 'social.status', access: 'read', inputSchema: { required: [] } }
  const write = { action: 'social.publish', access: 'write' }
  const failed = { code: 'TRANSPORT', actions: [status], busy: false }
  const ok = { actions: [write], busy: false }
  const intro = recoveryFor([status.action])
  const setup = () => {
    const life = new AbortController()
    const calls = []
    const owner = trackReceipts(
      {
        controller: {
          send: async (op, response) => {
            calls.push(op.action)
            return Object.freeze({ ...response })
          },
        },
        close: () => life.abort(),
      },
      intro,
      life.signal,
    )
    return { ...owner, life, calls }
  }
  const a = setup(),
    b = setup()
  const first = await a.controller.send(write, failed)
  const form = new AbortController()
  const other = confirmed(first, form.signal)
  let done = false
  const feedback = confirmed(first).then((v) => {
    done = true
    return v
  })
  const second = await b.controller.send(write, failed)
  await b.controller.send(status, ok)
  assert.equal(await confirmed(second), true)
  await a.controller.send(status, failed)
  form.abort()
  assert.equal(await other, false)
  assert.equal(done, false)
  const accepted = await a.controller.send(status, ok)
  assert.equal(await confirmed(accepted), true)
  assert.equal(await feedback, true)
  assert.equal(first.code, 'TRANSPORT')
  assert.deepEqual(a.calls, ['social.publish', 'social.status', 'social.status'])
  for (const end of ['close', 'abort', 'other', 'not-found']) {
    const x = setup()
    const unresolved = confirmed(await x.controller.send(write, failed))
    if (end === 'close') x.close()
    if (end === 'abort') x.life.abort()
    if (end === 'other') await x.controller.send({ ...status, action: 'social.read' }, ok)
    if (end === 'not-found') await x.controller.send(status, { code: 'NOT_FOUND', busy: false, actions: [] })
    assert.equal(await unresolved, false, end)
    x.close()
  }
  a.close()
  b.close()
})
