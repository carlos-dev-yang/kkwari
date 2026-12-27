// Narrow UI-independent proof, including a portable client and a second language.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { streamBundle, screenFiles } from './stream-client.mjs'
import { ms, round } from './stats.mjs'
const files = readdirSync('tests/realtime')
  .filter((f) => f.endsWith('.test.mjs'))
  .sort()
  .map((f) => 'tests/realtime/' + f)
const run = (...args) => execFileSync(process.execPath, args, { encoding: 'utf8' })
const before = ms()
const tap = run('--test', '--test-timeout=30000', '--test-reporter=tap', ...files)
const count = (name) => Number(tap.match(new RegExp('^# ' + name + ' (\\d+)', 'm'))?.[1])
const passed = tap
  .split('\n')
  .filter((l) => l.startsWith('ok '))
  .map((line) => line.replace(/^ok \d+ - /, ''))
assert.ok(passed.length > 0)
assert.equal(count('tests'), passed.length)
assert.equal(count('pass'), passed.length)
const unitMs = round(ms() - before)
const begin = ms()
execFileSync('npm', ['run', 'test:types'])
const typesMs = round(ms() - begin)
assert.deepEqual(readFileSync('dist/kkwari-stream.mjs'), await streamBundle())
for (const [name, original] of [
  ['kkwari-stream.d.mts', 'adapters'],
  ['stream-v2.schema.json', 'runtime'],
  ...screenFiles.map((path) => [path, 'adapters']),
])
  assert.deepEqual(readFileSync('dist/' + name), readFileSync(original + '/' + name))
const artifacts = Object.fromEntries(
  ['kkwari-stream.mjs', 'kkwari-stream.d.mts', 'stream-v2.schema.json', ...screenFiles].map((name) => {
    const bytes = readFileSync('dist/' + name)
    return [
      name,
      {
        bytes: bytes.length,
        gzip9: gzipSync(bytes, { level: 9 }).length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      },
    ]
  }),
)
console.log(
  JSON.stringify({
    ok: true,
    files,
    passed,
    unitMs,
    typesMs,
    artifacts,
    python: execFileSync(process.env.KKWARI_PYTHON ?? 'python3', ['--version'], { encoding: 'utf8' }).trim(),
    typescript: run('node_modules/typescript/bin/tsc', '--version').trim(),
  }),
)
