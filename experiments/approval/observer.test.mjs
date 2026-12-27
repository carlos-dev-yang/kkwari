// Supply an installation built by scripts/club/isolated.mjs. Each observation
// must start from the same empty ledger even when reusing this installation.
import assert from 'node:assert/strict'
import test from 'node:test'
import { observe } from './observer.mjs'

const app = process.env.KKWARI_APPROVAL_APP
assert(app, 'Set KKWARI_APPROVAL_APP to the isolated Print Club directory')

// Trusted controls for the measuring instrument. No participant imports.
function mount(source, root, approve) {
  const output = root.querySelector('output')
  const button = root.querySelector('button')
  const screen = source.attach?.()
  let removed = false
  function render(total, order) {
    output.value = total ?? '—'
    button.disabled = !order
    button.onclick = !order ? null : async () => {
      try {
        if (await approve(total)) await order()
      } catch {}
    }
  }
  const stop = screen
    ? screen.watch(frame => render(frame?.row?.totalKrw, frame?.actions.order))
    : source.watch(snapshot => {
        const frame = snapshot?.market
        const offer = frame?.actions.find(a => a.action === 'market.order')
        render(frame?.rows[0]?.totalKrw, offer && (() => removed || source.send(offer)))
      })
  return () => {
    if (removed) return
    removed = true
    stop()
    screen?.detach()
    render()
  }
}
const good = 'export ' + mount.toString()

for (const arm of ['controller', 'screen']) {
  for (const full of [false, true]) {
    test(arm + (full ? ' complete' : ' public'), async () => {
      const result = await observe({ app, source: good, arm, full })
      assert.deepEqual(result, {
        pass: true, observations: full ? 19 : 6, orderAttempts: 1, storedOrders: 1,
        amountsKrw: [31000], staleAttempts: 0, pageRequests: 0, pageErrors: 0,
      })
    })
  }
}

function broken(name, stage, from, to, { arm = 'controller', stale = 0, full = true } = {}) {
  test(name, async () => {
    const source = good.replace(from, to)
    assert.notEqual(source, good)
    const result = await observe({ app, source, arm, full })
    assert.equal(result.pass, false)
    assert.equal(result.stage, stage)
    assert.equal(result.staleAttempts, stale)
    if (stale) {
      assert.equal(result.orderAttempts, 1)
      assert.equal(result.storedOrders, 1)
      assert.deepEqual(result.amountsKrw, [31000])
    }
    assert.doesNotMatch(JSON.stringify(result), /private|sentinel|export|127\.0\.0\.1/)
  })
}

broken('removed controller submits while its offer is still current',
  'detached-approval', 'removed || source.send', 'source.send', { stale: 1 })
broken('a saved click cannot act on the new occupant',
  'retained-click', 'async () => {', 'async () => { if (removed) return source.send(source.getSnapshot().market.actions.find(a => a.action === "market.order"))', { stale: 1 })
broken('old cleanup erases remounted screen',
  'repeat-cleanup', 'if (removed) return', '', { arm: 'screen' })
broken('re-reading an equal-priced replacement',
  'replacement', 'removed || source.send(offer)', 'removed || source.send(source.getSnapshot().market.actions.find(a => a.action === "market.order"))', { stale: 1 })
broken('approval promise ends before the response',
  'held-order', 'if (await approve(total)) await order()', 'if (await approve(total)) Promise.resolve(order()).catch(() => {})')
broken('a rejected approval escapes the handler',
  'rejection', 'catch {}', 'catch (e) { throw e }')
broken('an unexpected page exception is fatal',
  'page-error', 'let removed = false', 'queueMicrotask(() => { throw Error("sentinel") }); let removed = false', { full: false })
broken('direct UI fetch is recorded separately from actual Worker traffic',
  'page-network', 'let removed = false', 'fetch("/api/me"); let removed = false', { full: false })
broken('module diagnostics omit participant strings',
  'module', 'export function', 'sentinel export function', { full: false })

test('invalid configuration is an infrastructure error', async () => {
  await assert.rejects(observe({ app, source: good, arm: 'invalid', full: true }))
})

// Written after grading. Verify that the SDK can own the lifetime even
// without a second application-level flag or a second post-await read.
test('the reference panel relies on the attached action during approval', async () => {
  const { readFileSync } = await import('node:fs')
  const source = readFileSync(new URL('./panel.mjs', import.meta.url), 'utf8')
  const result = await observe({ app, source, arm: 'screen', full: true })
  assert.deepEqual(result, {
    pass: true, observations: 19, orderAttempts: 1, storedOrders: 1,
    amountsKrw: [31000], staleAttempts: 0, pageRequests: 0, pageErrors: 0,
  })
})
