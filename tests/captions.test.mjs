import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { root } from '../node/cores.mjs'

const adapter = root + 'examples/captions.py'
const python = spawnSync('python3', ['--version']).status === 0
const commands = [
  { action: 'vote.select', input: { pollId: 'open', candidateId: 'green' } },
  { action: 'edition.quote', input: { copies: 101, inks: 2 } },
  { action: 'workshop.read', input: { workshopId: 'ws-7' } },
  { action: 'vote.submit', input: {} },
]
const input = commands.map((c) => JSON.stringify(c)).join('\n') + '\n'
test(
  'a Python presentation can interleave three features and renders only public results',
  { skip: !python },
  () => {
    const source = readFileSync(adapter, 'utf8')
    assert.doesNotMatch(source, /vote|booking|edition|reservation|workshop|ballot|quote/i)
    for (const target of ['native', 'wasm']) {
      const args = ['--scope', 'review', '--target', target]
      const py = spawnSync('python3', [adapter, ...args], { input, encoding: 'utf8' })
      assert.equal(py.status, 0, py.stderr)
      const cli = spawnSync(root + 'kkwari', ['batch', ...args], { input, encoding: 'utf8' })
      const views = cli.stdout
        .trim()
        .split('\n')
        .map((s) => JSON.parse(s))
      assert.deepEqual(
        views.map((v) => v.phase),
        ['voteSelected', 'quoted', 'ready', 'voteRecorded'],
      )
      const captions = py.stdout.trim().split('\n\n')
      assert.equal(captions.length, views.length)
      for (const [i, v] of views.entries()) {
        const [title, body, choices] = captions[i].split('\n')
        const { phase, actions, ...data } = v
        assert.equal(title, i + 1 + ' · ' + phase)
        assert.deepEqual(JSON.parse(body), data)
        assert.equal(choices, '다음 동작  ' + actions.join(' · '))
      }
      assert.doesNotMatch(py.stdout, /operationId|requestId|generation|checkedAt/)
    }
  },
)
test('the presentation forwards raw input without lossy parsing', { skip: !python }, () => {
  const output = spawnSync('python3', [adapter], {
    input: '{"action":"edition.quote","input":{"copies":1.000000000000000001,"inks":1}}\n',
    encoding: 'utf8',
  })
  assert.equal(output.status, 1)
  assert.match(output.stdout, /INVALID_TYPE/)
  assert.match(output.stdout, /\$\.input\.copies/)
})
