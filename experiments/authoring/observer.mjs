// The held-out evaluator controls the sequence. Neither implementation supplies answers.
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launch } from '../../scripts/browser.mjs'
import { serve } from '../../docs/site/test/local.mjs'

// pages, sheets including cover, unused interior faces
const policy = [[1,1,3], [14,4,2], [24,6,0], [25,8,3], [28,8,0], [43,12,1], [44,12,0]]
// copies, wrap, boxes, free slots
const feature = [[1,false,1,11], [12,false,1,0], [13,false,2,11], [9,true,1,0], [10,true,2,8],
  [19,true,3,8], [35,true,4,1], [36,true,4,0], [48,false,4,0]]
function checks(job) {
  const cases = job === 'policy' ?
    policy.map(([pages,sheets,blanks]) => [{pages}, {sheets,blanks}]) :
    feature.map(([copies,wrap,boxes,unused]) => [{copies,wrap}, {boxes,unused}])
  const refusals = job === 'policy'
    ? [{pages:45}, {pages:64}, {pages:0}, {pages:1.5}, {pages:'4'}, {pages:8,admin:true}, {}]
    : [{copies:37,wrap:true}, {copies:49,wrap:false}, {copies:0,wrap:true}, {copies:1.5,wrap:true},
      {copies:10,wrap:'false'}, {copies:10,wrap:1}, {copies:1}, {copies:1,wrap:false,admin:true}]
  return [...cases, ...refusals.map(input => [input, null]), cases[1]]
}

async function rules(page, arm, job) {
  const steps = checks(job)
  const observations = await page.evaluate(async ({arm,job,steps}) => {
    const id = job === 'policy' ? 'booklet' : 'parcel'
    const verb = job === 'policy' ? 'plan' : 'pack'
    const observations = []
    const app = arm === 'js' ? null : await (await import('/kkwari/index.mjs')).startKkwari()
    const instance = app ? null : (await import('/' + id + '.mjs')).create()
    const frame = () => app.controller.getSnapshot()[id]
    const read = () => instance ? instance.read() : frame().rows[0]
    for (const [input] of steps) {
      let code
      if (app) {
        const action = frame().actions.find(a => a.action === id + '.' + verb)
        if (!action) throw Error('Missing action')
        try { code = (await app.controller.send(action, input)).code } catch (e) { code = e.code ?? 'exception' }
      } else {
        try { instance[verb](input) } catch (e) { code = e.code ?? 'exception' }
      }
      const row = read()
      observations.push({ accepted: !code, code: code ?? null, row: row ? { ...row } : null })
    }
    await app?.close()
    return observations
  }, { arm, job, steps })
  let previous
  for (const [i,[,expected]] of steps.entries()) {
    const actual = observations[i]
    assert.equal(actual.accepted, !!expected, 'acceptance at step ' + i)
    if (!expected) {
      assert.ok(['INVALID_INPUT','UNKNOWN_FIELD','INVALID_TYPE','MISSING_FIELD','OUT_OF_RANGE','INVALID_FORMAT'].includes(actual.code),
        'Unexpected refusal ' + actual.code)
      if (i === (job === 'policy' ? policy.length : feature.length)) assert.equal(actual.code, 'INVALID_INPUT')
    }
    assert.deepEqual(actual.row, expected ?? previous, 'preserved result at step ' + i)
    if (expected) previous = expected
  }
  return { observations: steps.length }
}

async function panel(page, arm, full) {
  return page.evaluate(async ({arm,full}) => {
    const app = await (await import('/kkwari/index.mjs')).startKkwari()
    const { mount } = await import('/panel.mjs')
    const source = arm === 'controller' ? app.controller : app.flows.meter
    const root = document.querySelector('section')
    const output = root.querySelector('output'), button = root.querySelector('button')
    const read = () => app.controller.getSnapshot().meter?.rows[0]?.meterCount
    const add = amount => app.flows.meter.getSnapshot().actions.add({amount})
    let count = 0
    function expect(label, text, enabled) {
      if (output.value !== text || button.disabled !== !enabled)
        throw Error(label + ' expected ' + text + ' and enabled=' + enabled + ', saw ' + output.value + ' and enabled=' + !button.disabled)
      count++
    }
    const wait = () => new Promise(r => setTimeout(r, 32))
    const unmount = mount(source, root)
    expect('initial', '—', false)
    await add(7)
    expect('sibling', '7', true)
    if (typeof button.onclick !== 'function') throw Error('Missing click')
    if (full) {
      const old = button.onclick
      await add(3)
      expect('changed', '10', true)
      await old.call(button, new Event('click'))
      await wait()
      if (read() !== 10) throw Error('Replaced old action with newer one')
      expect('old event', '10', true)
    }
    button.click()
    for (let i = 0; i < 40 && read() !== 0; ++i) await wait()
    expect('reset', '0', true)
    if (read() !== 0) throw Error('Unchanged engine')
    if (full) {
      const saved = button.onclick
      unmount()
      expect('detach', '—', false)
      if (button.onclick || typeof saved !== 'function') throw Error('Leaked or missing click')
      const before = app.controller.getSnapshot()
      await saved.call(button, new Event('click'))
      await wait()
      if (app.controller.getSnapshot() !== before) throw Error('Saved click usable after detach')
      await add(13)
      expect('detached update', '—', false)
      const again = mount(source, root)
      expect('return', '13', true)
      await app.close()
      await wait()
      expect('closed', '—', false)
      again()
    }
    return { observations: count }
  }, { arm, full })
}

export async function observe(dir, job, arm, full) {
  const site = join(dir, 'dist')
  const files = readdirSync(site, { recursive: true, withFileTypes: true })
    .filter(f => f.isFile() && /\.(html|mjs|wasm)$/.test(f.name))
    .map(f => join(f.parentPath, f.name).slice(site.length + 1))
  const browser = await launch('chromium')
  const server = await serve(site, files)
  const errors = []
  try {
    const page = await browser.newPage()
    let workers = 0
    page.on('worker', () => ++workers)
    page.on('pageerror', e => errors.push(e.message))
    page.setDefaultTimeout(8000)
    await page.goto(server.url + 'index.html')
    const result = await (job === 'ui' ? panel(page, arm, full) : rules(page, arm, job))
    assert.equal(workers, arm === 'js' ? 0 : 1, 'Worker creation count')
    assert.deepEqual(errors, [])
    return result
  } finally {
    server.close()
    await browser.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { copyFileSync } = await import('node:fs')
  copyFileSync('panel.mjs','dist/panel.mjs')
  try {
    console.log(JSON.stringify(await observe(process.cwd(), 'ui', process.argv[2], false)))
  } catch (error) {
    console.error(error.message.split('\n')[0])
    process.exitCode = 1
  }
}
