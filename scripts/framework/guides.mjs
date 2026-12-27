// Keep the documentation in the executable test path. Read only guides from
// this checkout or the exact tarball installed in our throwaway test app.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

export function blocks(path) {
  const text = readFileSync(path, 'utf8')
  return [...text.matchAll(/```(\w+)\r?\n([\s\S]*?)```/g)].map(([, language, source]) => ({
    language,
    source,
  }))
}

export function block(path, language, contains) {
  const items = blocks(path).filter((item) => item.language === language && item.source.includes(contains))
  assert.equal(items.length, 1, path)
  return items[0].source
}
