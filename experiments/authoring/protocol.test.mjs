import assert from 'node:assert/strict'
import test from 'node:test'
import { brief } from './brief.mjs'
import { permissions } from './runner.mjs'

for (const name of ['policy', 'feature', 'ui']) {
  const pair = name === 'ui' ? ['controller','flows','screen'] : ['js','kkwari']
  test(name + ' preserves the task and limits files to its own arm', () => {
    assert.equal(new Set(pair.map(arm => brief(name, arm).split('\n')[0])).size, 1)
    assert.throws(() => brief(name, 'bad'))
    for (const arm of pair) {
      for (const file of ['setup.json', 'work.mjs', '../panel.mjs', 'engine/host.json',
        'engine/features/parcel/../booklet/mod.rs', 'cases/booklet/../parcel.json', 'cases/private/limit.json'])
        assert.equal(permissions(name, arm, file), false, file)
      const module = arm === 'kkwari' ? 'engine/features/booklet/mod.rs' : 'booklet.mjs'
      const tests = arm === 'kkwari' ? 'engine/features/parcel/cases/limit.json' : 'cases/parcel/limit.json'
      assert.equal(permissions(name,arm,module), name === 'policy')
      assert.equal(permissions(name,arm,tests), name === 'feature')
      assert.equal(permissions(name,arm,'panel.mjs'), name === 'ui')
    }
  })
}
