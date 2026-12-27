import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { openProbe, until } from './probe.mjs'

// Delayed automatic observations must not occupy the command lane.
// A pause is complete *before* the link is allowed to release the response.
async function pause(a) {
  const frame = await a.ok('pulse.read', { minutes: 5 })
  assert.equal(frame.minutes, 5)
  const tick = a.link.hold('pulse.tick')
  assert.equal(await tick.reached(), 200)
  const prior = await a.view('pulse')
  const mark = a.link.log.length
  const start = performance.now()
  const submitted = a.ok('pulse.pause')
  let paused
  submitted
    .then((row) => {
      paused = row
    })
    .catch(() => {})
  try {
    await until(() => paused, 'local pause before releasing delayed tick', 2500)
    await submitted
    assert.equal(paused.paused, true)
    assert.deepEqual(a.link.log.slice(mark), [])
  } finally {
    tick.pass()
  }
  const ms = Math.round(performance.now() - start)
  await wait(100)
  const settled = await a.view('pulse')
  assert.equal(settled.sequence, prior.sequence)
  assert.equal(settled.minutes, 5)
  assert(settled.paused)
  const resumed = await a.ok('pulse.resume')
  assert(!resumed.paused)
  assert.equal(resumed.minutes, 5)
  assert(resumed.sequence > prior.sequence)
  return { ms, minutes: resumed.minutes, localOutbound: 0, lateTickIgnored: true }
}

// Each held social.read represents a real earlier server state. Keep
// posting over SSE while these requests cross causally newer notifications.
async function feed(a, b, ledger) {
  const steps = 12
  const first = ledger().Social
  assert.equal((await a.view('social')).sequence, first)
  const post = async (step) => {
    const receipt = await b.ok('social.publish', { sku: 'coast', body: 'Continuous feed #' + step })
    const stamp = ledger().Social
    assert.equal(receipt.sequence, stamp)
    await until(() => a.link.delivered('social') === stamp, 'inbound feed version ' + stamp)
    // Allow the Worker to enter its guarded read before resuming HTTP.
    await wait(50)
    return stamp
  }
  const trace = []
  await a.page.evaluate(() => {
    const { controller } = owner
    window.frames = []
    window.off = controller
      .select((s) => s.social)
      .watch((view) => {
        if (view?.rows[0])
          window.frames.push({
            seq: view.rows[0].sequence,
            write: view.actions.some((x) => x.access === 'write'),
          })
      })
  })
  let held = a.link.hold('social.read')
  const states = [first, await post(1)]
  for (let n = 2; n <= steps; n++) {
    assert.equal(await held.reached(), 200)
    const next = a.link.hold('social.read')
    states.push(await post(n))
    held.pass()
    held = next
    assert.equal(await held.reached(), 200)
    const latest = await a.view('social')
    assert(latest.sequence <= states[n - 1])
    assert(!(await a.offered('social.publish')))
    trace.push(latest.sequence)
  }
  const during = await a.page.evaluate(() => window.frames.slice())
  const advanced = during.filter((x) => x.seq > first)
  assert(new Set(advanced.map((x) => x.seq)).size >= 3, 'continuous input starved the feed: ' + trace)
  assert(
    advanced.every((x) => !x.write),
    'writes opened on a superseded observation',
  )
  assert.equal(trace[0], first, 'one superseded result should have been skipped')
  held.pass()
  await until(
    async () => (await a.view('social')).sequence === states.at(-1) && (await a.offered('social.publish')),
    'latest post and its write offer',
  )
  const all = await a.page.evaluate(() => {
    off()
    return frames.map((f) => f.seq)
  })
  assert.deepEqual(
    all,
    [...all].sort((a, b) => a - b),
  )
  assert(all.every((seq) => states.includes(seq)))
  const db = ledger()
  assert.equal(Object.values(db.Operations).filter((x) => x.Action === 'social.publish').length, steps)
  const view = await a.view('social')
  assert(view.posts.some((p) => p.body === 'Continuous feed #' + steps))
  return {
    stored: steps,
    observed: [...new Set(all)],
    whileBehind: [...new Set(trace)],
    supersededWriteOffers: 0,
  }
}

export async function continuous({ browser, ...service }) {
  const a = await openProbe(browser, service, 'mina')
  let b
  try {
    const chart = await pause(a)
    b = await openProbe(browser, service, 'jun')
    const timeline = await feed(a, b, service.ledger)
    assert.deepEqual([...a.errors, ...b.errors], [])
    return { chart, timeline }
  } finally {
    await Promise.all([a.close(), b?.close()])
  }
}
