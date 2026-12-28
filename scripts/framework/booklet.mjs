// The consumer also tests a projection with both page counts private.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function compareBooklet(project, capacity, prior, corrected) {
  const results = []
  const { withTool } = await import(pathToFileURL(join(project, 'tools.mjs')))
  for (const mode of ['run', 'mcp']) {
    await withTool(project, 'booklet', mode, async ({ get, send }) => {
      const plan = (view, pages) => send(view, 'booklet.plan', { pages })
      const start = await get()
      assert.deepEqual(start.rows, [])
      assert.deepEqual(start.actions[0].inputSchema.properties.pages, { type: 'integer', minimum: 1, maximum: 64 })
      const limit = { requested: 52, capacity, reason: 'CAPACITY_EXCEEDED', retryable: false }
      const first = await plan(start, 52)
      assert.equal(first.code, 'UNAVAILABLE')
      assert.deepEqual(first.rows, [limit])
      assert.deepEqual(await get(), first)
      const accepted = await plan(first, 14)
      assert.equal(accepted.code, undefined)
      assert.deepEqual(accepted.rows, [prior])
      for (const pages of [0, 65]) {
        assert.deepEqual(await plan(accepted, pages), { error: { code: 'OUT_OF_RANGE', path: '$.input.pages' } })
        assert.deepEqual(await get(), accepted)
      }
      const denied = await plan(accepted, 52)
      assert.notEqual(denied.revision, accepted.revision)
      assert.equal(denied.code, 'UNAVAILABLE')
      assert.deepEqual(denied.rows, [{ ...prior, ...limit }])
      assert.deepEqual(denied.actions.map(item => item.action), ['booklet.plan'])
      assert.deepEqual(await get(), denied)
      const recovered = await plan(denied, denied.rows[0].capacity)
      assert.equal(recovered.code, undefined)
      assert.deepEqual(recovered.rows, [corrected])
      assert.deepEqual(await get(), recovered)
      results.push({
        firstRefusal: first.rows[0],
        previous: accepted.rows[0], code: denied.code, refusal: denied.rows[0],
        actions: denied.actions.map(item => item.action), revised: recovered.rows[0],
      })
    })
  }
  assert.deepEqual(results[0], results[1])
  return results[0]
}
