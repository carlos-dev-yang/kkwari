// Exercise the installed protocols without the sample client's approval filter.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { withTool } from '../../examples/tools.mjs'

async function exercise({ get, send }, limit) {
  const initial = await get()
  const review = (view, quantity) => send(view, 'seats.review', { quantity })
  const confirm = view => send(view, 'seats.confirm')
  const actions = view => view.actions.map(a => a.action)
  const refusal = {
    requested: limit + 1, capacity: limit, confirmed: false, reason: 'CAPACITY_EXCEEDED', retryable: false,
  }
  assert.deepEqual(initial.rows, [])
  assert.deepEqual(actions(initial), ['seats.review'])
  for (const [quantity, code] of [[JSON.rawJSON('1.0000000000000001'), 'INVALID_TYPE'], [9, 'OUT_OF_RANGE']]) {
    assert.deepEqual(await review(initial, quantity), { error: { code, path: '$.input.quantity' } })
    assert.deepEqual(await get(), initial)
  }

  const first = await review(initial, limit + 1)
  assert.equal(first.code, 'UNAVAILABLE')
  assert.deepEqual(first.rows, [refusal])
  assert.deepEqual(actions(first), ['seats.review'])
  const accepted = await review(first, limit)
  assert.deepEqual(accepted.rows, [{ seatCount: limit, confirmed: false }])
  assert.deepEqual(actions(accepted), ['seats.review', 'seats.confirm'])

  // A schema error never reaches the handler, so even the offer is unchanged.
  for (const quantity of [0, 9]) {
    assert.deepEqual(await review(accepted, quantity), { error: { code: 'OUT_OF_RANGE', path: '$.input.quantity' } })
    assert.deepEqual(await get(), accepted)
  }

  const denied = await review(accepted, limit + 1)
  assert.notEqual(denied.revision, accepted.revision)
  assert.equal(denied.code, 'UNAVAILABLE')
  assert.deepEqual(denied.rows, [{ ...refusal, seatCount: limit }])
  assert.deepEqual(actions(denied), ['seats.review'])
  assert.deepEqual(await get(), denied)
  assert.deepEqual(await confirm(accepted), { error: { code: 'STALE_VIEW' } })
  assert.deepEqual(await confirm(denied), { error: { code: 'NOT_ALLOWED' } })
  assert.deepEqual(await get(), denied)

  const fresh = await review(denied, limit)
  assert.notEqual(fresh.revision, accepted.revision)
  assert.deepEqual(fresh.rows, accepted.rows)
  assert.deepEqual(actions(fresh), actions(accepted))
  const done = await confirm(fresh)
  assert.deepEqual(done.rows, [{ seatCount: limit, confirmed: true }])
  assert.deepEqual(actions(done), [])
}

export async function checkHeadless(app, limit) {
  for (const mode of ['run', 'mcp']) await withTool(app, 'seats', mode, session => exercise(session, limit))
}

// Compare both user instructions with the same client policy. Count actual sends.
export async function compareSeats(app, limit) {
  const { reserve } = await import(pathToFileURL(join(app, 'agent.mjs')))
  const report = {}
  for (const allowCapacity of [false, true]) {
    const task = allowCapacity ? 'capacityAllowed' : 'exact'
    const result = {}
    for (const protocol of ['run', 'mcp']) {
      result[protocol] = await withTool(app, 'seats', protocol, async ({ get, send }) => {
        const calls = []
        const steps = await reserve({ get, send(view, action, input) {
          calls.push([action, input?.quantity])
          return send(view, action, input)
        } }, [7], { confirm: true, allowCapacity })
        assert.deepEqual(calls, allowCapacity
          ? [['seats.review', 7], ['seats.review', limit], ['seats.confirm', undefined]]
          : [['seats.review', 7]])
        return steps
      })
    }
    assert.deepEqual(result.run, result.mcp)
    const steps = result.mcp
    assert.deepEqual(steps[1].row, {
      requested: 7, capacity: limit, reason: 'CAPACITY_EXCEEDED', retryable: false, confirmed: false,
    })
    assert.deepEqual(steps[1].actions, ['seats.review'])
    assert.deepEqual(steps.map(s => s.step), allowCapacity
      ? ['start', 'alternative', 'review', 'confirm'] : ['start', 'stopped'])
    if (allowCapacity) {
      assert.deepEqual(steps[2].row, { seatCount: limit, confirmed: false })
      assert.deepEqual(steps[3].row, { seatCount: limit, confirmed: true })
      assert.deepEqual(steps[3].actions, [])
    } else assert.equal(steps.at(-1).error, 'UNAVAILABLE')
    report[task] = steps
  }
  return report
}

// Alter only what the client sees. A missing or inconsistent signal must not
// trigger a guess, a second fallback, or a confirmation of an earlier request.
export async function checkApproval(app) {
  const { reserve } = await import(pathToFileURL(join(app, 'agent.mjs')))
  const review = { action: 'seats.review', inputSchema: { properties: {
    quantity: { type: 'integer', minimum: 1, maximum: 8 },
  } } }
  const initial = { revision: 'start', rows: [], actions: [review] }
  const refused = {
    revision: 'refusal', code: 'UNAVAILABLE', actions: [review],
    rows: [{ confirmed: false, reason: 'CAPACITY_EXCEEDED', requested: 7, capacity: 4, retryable: false }],
  }
  const success = {
    revision: 'accepted', actions: [review, { action: 'seats.confirm' }],
    rows: [{ confirmed: false, seatCount: 4 }],
  }
  async function check(change, expected, confirm = true, allowCapacity = true) {
    const replies = structuredClone([refused, success])
    const reads = structuredClone([initial, refused, success])
    change(replies, reads)
    const calls = []
    const steps = await reserve({
      get: () => reads.shift(),
      send(view, action, input) {
        calls.push(input?.quantity ?? action)
        assert.deepEqual(calls, expected.slice(0, calls.length))
        return replies.shift()
      },
    }, [7], { confirm, allowCapacity })
    assert.deepEqual(calls, expected)
    assert.equal(steps.at(-1).step, confirm === true ? 'stopped' : 'review')
  }
  await check(([reply], [, read]) => { delete reply.rows[0].capacity; delete read.rows[0].capacity }, [7])
  await check((_, [, read]) => { read.rows[0].capacity = 3 }, [7])
  await check((_, [, read]) => { read.revision = 'changed' }, [7])
  await check(([reply], [, read]) => { reply.rows[0].capacity = read.rows[0].capacity = 7 }, [7])
  await check((replies, reads) => {
    const second = { ...refused, revision: 'second', rows: [{ ...refused.rows[0], requested: 4, capacity: 3 }] }
    replies[1] = reads[2] = second
  }, [7, 4])
  await check((_, [, , read]) => { read.revision = 'changed' }, [7, 4])
  await check((_, [, , read]) => { read.rows[0].seatCount = 3 }, [7, 4])
  await check((_, [, , read]) => { read.actions.pop() }, [7, 4])
  await check(() => {}, [7, 4], false)
  await check(() => {}, [7], true, 'false')
  await check(() => {}, [7, 4], 'false')
}

// One session, two callers. Rust invalidates the old confirmation. It cannot
// infer whether a user approved a new request made outside the sample client.
export async function consentBoundary(app) {
  const { reserve } = await import(pathToFileURL(join(app, 'agent.mjs')))
  return withTool(app, 'seats', 'mcp', async session => {
    const steps = await reserve(session, [4, 5], { confirm: true })
    const stopped = steps.at(-1)
    assert.equal(stopped.step, 'stopped')
    assert.equal(stopped.row.confirmed, false)
    const current = await session.get()
    assert.deepEqual(current.actions.map(a => a.action), ['seats.review'])
    assert.equal(current.rows[0].seatCount, 4)
    const fresh = await session.send(current, 'seats.review', { quantity: 4 })
    assert.notEqual(fresh.revision, current.revision)
    const done = await session.send(fresh, 'seats.confirm')
    assert.deepEqual(done.rows, [{ seatCount: 4, confirmed: true }])
    return { client: stopped, directMcpAfterNewReview: done.rows[0] }
  })
}
