import assert from 'node:assert/strict'
import { mkdirSync, renameSync } from 'node:fs'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { install } from './headless-client.mjs'

test('an independent suite cannot supply a workflow’s required cases, even for external', async t => {
  const { cli, file, read, write } = install(t, () => {})
  const { check } = await import(pathToFileURL(file('node_modules/kkwari/packages/kkwari/api.mjs')))
  cli('new', 'external')
  for (const feature of ['meter', 'external']) {
    cli('context', feature, '--case', 'reject')
    const against = feature + ' suite'
    const options = { project: file('.'), feature, against }
    const local = 'engine/features/' + feature + '/cases/reject.json'
    const outside = against + '/reject.json'
    mkdirSync(file(against))
    renameSync(file(local), file(outside))
    const missing = await check(options)
    assert.equal(missing.error?.code, 'MISSING_EXAMPLE', feature)
    assert.ok(missing.error.expected.includes('a refusal or failure code'))
    assert.equal(missing.runs, 0)

    const correct = JSON.parse(read(outside))
    write(local, correct)
    const combined = await check(options)
    assert.equal(combined.ok, true)
    assert.equal(combined.cases, 3)
    assert.equal(combined.viewChecks, 1)
    assert.equal(combined.reports.at(-1).file, 'external/reject.json')

    const wrong = structuredClone(correct)
    wrong.expect[feature + 'Count'] = 9999
    write(local, wrong)
    const internalFailure = await check(options)
    assert.equal(internalFailure.error.file, feature + '/reject')
    assert.equal(internalFailure.repro, './node_modules/.bin/kkwari check ' + feature + ' --case reject --json')
    assert.equal(internalFailure.reproArgs, undefined)
    write(local, correct)
    write(outside, wrong)
    const independentFailure = await check(options)
    assert.equal(independentFailure.error.file, 'external/reject.json')
    assert.equal(independentFailure.repro, undefined)
    assert.deepEqual(independentFailure.reproArgs, [
      './node_modules/.bin/kkwari', 'check', feature, '--against', against, '--json',
    ])
  }
})
