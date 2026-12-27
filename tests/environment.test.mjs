import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { configure } from '../node/env.mjs'
import { root } from '../node/paths.mjs'

const pair = { endpoint: 'https://example.invalid', key: 'never-print-me' }
for (const prefix of ['RELAY_', 'KKWARI_']) {
  test('accept ' + prefix + ' alone without passing credentials to children', () => {
    const env = {
      [prefix + 'PUBLIC_ENDPOINT']: pair.endpoint,
      [prefix + 'PUBLIC_TOKEN']: pair.key,
      [prefix + 'GALLERY_DB']: 'data/custom.json',
      [prefix + 'REVIEW_FILM']: 'review.mp4',
      RELAY_UNRELATED: 'outside',
    }
    const take = configure(env)
    assert.deepEqual(env, {
      KKWARI_GALLERY_DB: 'data/custom.json',
      KKWARI_REVIEW_FILM: 'review.mp4',
      RELAY_UNRELATED: 'outside',
    })
    assert.deepEqual(take(), pair)
  })
}

test('only an entire public connection from one namespace is eligible for publication', () => {
  for (const env of [
    { KKWARI_PUBLIC_ENDPOINT: pair.endpoint, RELAY_PUBLIC_TOKEN: pair.key },
    { RELAY_PUBLIC_ENDPOINT: pair.endpoint, KKWARI_PUBLIC_TOKEN: pair.key },
    { RELAY_PUBLIC_ENDPOINT: pair.endpoint, RELAY_PUBLIC_TOKEN: pair.key, KKWARI_PUBLIC_TOKEN: pair.key },
    { KKWARI_PUBLIC_ENDPOINT: pair.endpoint },
    { KKWARI_PUBLIC_TOKEN: pair.key },
    { RELAY_PUBLIC_ENDPOINT: '', RELAY_PUBLIC_TOKEN: pair.key },
  ]) {
    const take = configure(env)
    assert.deepEqual(env, {})
    assert.throws(take, { code: 'PUBLIC_CONNECTION_REQUIRED' })
  }
  assert.deepEqual(configure({})(), {})
})

test('same settings collapse once, conflicts stop both launchers with no value disclosure', () => {
  const env = { RELAY_ONLY: 'market', KKWARI_ONLY: 'market' }
  configure(env)
  assert.deepEqual(env, { KKWARI_ONLY: 'market' })
  for (const binary of ['kkwari', 'relay']) {
    const res = spawnSync(root + binary, ['help'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, KKWARI_DEMO_DB: pair.key, RELAY_DEMO_DB: 'other-value' },
    })
    assert.equal(res.status, 1)
    assert.match(res.stderr, /ENV_CONFLICT.*DEMO_DB/)
    assert.doesNotMatch(res.stdout + res.stderr, /never-print-me|other-value/)
  }
})

test('canonical and compatibility CLI have identical help and use the same native tools', () => {
  const help = (name) => spawnSync(root + name, ['help'], { encoding: 'utf8' })
  const current = help('kkwari')
  const legacy = help('relay')
  assert.equal(legacy.status, 0)
  assert.equal(current.status, 0)
  assert.equal(legacy.stdout, current.stdout)
  assert.match(current.stdout, /\.\/kkwari check/)
  assert.doesNotMatch(current.stdout, /\.\/relay\b/)
  assert.match(readFileSync(root + 'relay', 'utf8'), /import ['"]\.\/kkwari['"]/)
})
