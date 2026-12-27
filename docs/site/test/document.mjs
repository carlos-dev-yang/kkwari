import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'parse5'

export const root = new URL('../', import.meta.url)
export const read = path => readFileSync(new URL(path, root), 'utf8')
export const attr = (node, name) => node.attrs?.find(item => item.name === name)?.value
export const contents = node => node.value ?? (node.childNodes ?? []).map(contents).join('')
export const flatten = node => [node, ...(node.childNodes ?? []).flatMap(flatten)]
export const tags = (nodes, name) => nodes.filter(node => node.tagName === name)

export function document(source) {
  const errors = []
  const nodes = flatten(parse(source, { onParseError: error => errors.push(error.code) }))
  assert.deepEqual(errors, [])
  return nodes
}

export function examples(nodes) {
  return Object.fromEntries(nodes.filter(n => attr(n, 'data-example')).map(n => [attr(n, 'data-example'), contents(n)]))
}
