// Baseline author tool. Only author cases run here. Evaluation is a separate process.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

for (const id of process.argv.slice(2)) {
  const { create } = await import(pathToFileURL(join(process.cwd(), id + '.mjs')))
  const dir = join('cases', id)
  const files = readdirSync(dir).filter(n => n.endsWith('.json'))
  assert(files.length > 0)
  for (const name of files) {
    const { steps, expect } = JSON.parse(readFileSync(join(dir, name)))
    const instance = create()
    for (const { action, input, reject } of steps) {
      const [feature, verb] = action.split('.')
      assert.equal(feature, id)
      if (reject) assert.throws(() => instance[verb](input), { code: reject })
      else instance[verb](input)
    }
    const { actions, phases, effects, ...other } = expect
    assert.deepEqual(instance.read(), id === 'booklet' ? expect.layout : other, name)
  }
  console.log(id, files.length, 'cases passed')
}
