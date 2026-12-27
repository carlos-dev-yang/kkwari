// Run only after reviewing trusted submissions. This runs their Rust and JS.
// The original rubric and the following same-document check are distinct.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { readFileSync, readdirSync } from 'node:fs'
import { launch } from '../../scripts/browser.mjs'
import { archiveName } from '../../scripts/framework/release.mjs'
import { serve } from '../../docs/site/test/local.mjs'
import { summarize } from './report.mjs'
import { combine, replay } from './study.mjs'

const repo = resolve(import.meta.dirname, '../..')
const dir = join(repo, 'evidence/authoring')
const read = name => JSON.parse(readFileSync(join(dir, name), 'utf8'))
const file = name => join(dir, 'runs', name + '.json')
const sha = () => createHash('sha256').update(readFileSync(join(repo, 'dist/framework', archiveName))).digest('hex')
const hash = sha()
const summary = summarize()
assert.deepEqual(summary, read('summary.json'))
assert(['--pairs', undefined].includes(process.argv[2]) && process.argv.length <= 3, 'Use --pairs or no options')

// This additional probe was designed after the initial results. It cannot
// retroactively turn a passing study run into a failed submission.
async function interleave(folder, arm) {
  const site = join(folder, 'dist')
  const files = readdirSync(site, { recursive: true }).filter(name => /\.(html|mjs|wasm)$/.test(name))
  const server = await serve(site, files)
  let browser
  try {
    browser = await launch('chromium')
    const page = await browser.newPage()
    const errors = []
    let workers = 0
    page.on('worker', () => workers++)
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(server.url + 'index.html')
    const actual = await page.evaluate(async arm => {
      const app = arm === 'js' ? null : await (await import('/kkwari/index.mjs')).startKkwari()
      const owners = app ? null : {
        booklet: (await import('/booklet.mjs')).create(),
        parcel: (await import('/parcel.mjs')).create(),
      }
      const frame = id => app.controller.getSnapshot()[id]
      const value = id => {
        const data = app ? frame(id).rows[0] : owners[id].read()
        if (data && !Object.isFrozen(data)) throw Error(id + ' mutable result')
        return data ? { ...data } : {}
      }
      const run = async (id, action, input) => {
        try {
          if (!app) owners[id][action](input)
          else {
            const offer = frame(id).actions.find(a => a.action === id + '.' + action)
            if (!offer) throw Error('lost offer')
            const receipt = await app.controller.send(offer, input)
            if (receipt.code) return receipt.code
          }
          return 'OK'
        } catch (e) {
          if (!e.code) throw e
          return e.code
        }
      }
      const log = []
      for (const [pages, copies, wrap] of [['4', 1, 'false'], [44, 10, true], [45, 49, false],
        [25, 37, true], [24, 48, false]]) {
        const codes = await Promise.all([run('booklet', 'plan', { pages }), run('parcel', 'pack', { copies, wrap })])
        log.push([codes, value('booklet'), value('parcel')])
      }
      await app?.close()
      return log
    }, arm)
    const invalid = 'INVALID_INPUT', malformed = arm === 'js' ? invalid : 'INVALID_TYPE'
    assert.deepEqual(actual, [
      [[malformed, malformed], {}, {}],
      [['OK','OK'], { sheets: 12, blanks: 0 }, { boxes: 2, unused: 8 }],
      [[invalid,invalid], { sheets: 12, blanks: 0 }, { boxes: 2, unused: 8 }],
      [['OK',invalid], { sheets: 8, blanks: 3 }, { boxes: 2, unused: 8 }],
      [['OK','OK'], { sheets: 6, blanks: 0 }, { boxes: 4, unused: 0 }],
    ])
    assert.deepEqual(errors, [])
    assert.equal(workers, arm === 'js' ? 0 : 1)
    return { pairedSteps: actual.length, workers }
  } finally {
    server.close()
    await browser?.close()
  }
}

const result = { archiveSha256: hash, studyArchiveSha256: summary.archiveSha256, replays: [], integrations: [] }
if (!process.argv[2]) {
  for (const name of readdirSync(join(dir,'runs')).sort()) {
    const item = await replay(join(dir, 'runs', name))
    result.replays.push({ name, ...item })
    console.error('Replayed', name)
  }
}
for (const name of readdirSync(join(dir,'merges')).sort()) {
  const key = name.slice(0, -5)
  const { additional, ms, ...main } = await combine(file('policy-' + key), file('feature-' + key), interleave)
  const { ms: previousMs, ...prior } = read('merges/' + name)
  assert.deepEqual(main, prior)
  result.integrations.push({ name, ...main, additional })
  console.error('Replayed pair', name)
}
assert.equal(sha(), hash)
console.log(JSON.stringify(result, null, 2))
