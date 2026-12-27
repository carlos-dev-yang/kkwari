// Rust view::Binding::project can emit a shared-only row for an empty list.
// A named group with no permitted children must not even disclose its length.
import assert from 'node:assert/strict'
import test from 'node:test'
import { project, queryNames, taskContract } from '../../scripts/client/types.mjs'

const scalar = { type: 'integer' }
const object = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required })
const schema = {
  output: object({
    basket: object({
      total: scalar,
      note: { type: 'string' },
      private: scalar,
      products: { type: 'array', items: object({ price: scalar, vendor: { type: 'string' } }) },
    }, ['total', 'private', 'products']),
  }, []),
  review: object({ history: object({ count: scalar }) }, []),
  view: {
    omit: ['basket.private'],
    columns: [
      { path: 'basket.total', grant: 'public' },
      { path: 'basket.note', grant: 'public' },
      { path: 'basket.products[].price', grant: 'customer' },
      { path: 'basket.products[].vendor', grant: 'extra' },
      { path: 'history.count', grant: 'reviewer' },
    ],
  },
}

test('flattened list fields are optional on the shared-only row, not a single product reader', () => {
  const visible = project(schema, ['public', 'customer'])
  assert.equal(visible.repeated, true)
  assert.deepEqual(visible.fields, {
    total: { type: 'number', optional: false },
    note: { type: 'string', optional: true },
    price: { type: 'number', optional: true },
  })
  const publicView = project(schema, ['public'])
  assert.equal(publicView.repeated, false)
  assert.deepEqual(Object.keys(publicView.fields), ['total', 'note'])
})

test('named lists preserve per-leaf grants and do not reveal a private group or an omitted field', () => {
  const grouped = { ...schema, view: { ...schema.view, groups: [{ path: 'basket.products' }] } }
  const publicView = project(grouped, ['public'])
  assert.deepEqual(Object.keys(publicView.fields), ['total', 'note'])
  const customer = project(grouped, ['public', 'customer'], ['extra'])
  assert.equal(customer.repeated, false)
  assert.deepEqual(Object.keys(customer.fields), ['total', 'note', 'products'])
  assert.equal(customer.fields.products.optional, false)
  assert.match(customer.fields.products.type, /readonly price: number/)
  assert.match(customer.fields.products.type, /readonly vendor\?: string/)
  const reviewer = project(grouped, ['public', 'reviewer'])
  assert.deepEqual(reviewer.fields.count, { type: 'number', optional: true })
  assert.equal(reviewer.fields.total.optional, true)
  assert.throws(() => project({ ...schema, output: object({}) }, ['public']), /basket.total/)
})

// Deliberately use different root, field and enum names from OrderPage.
// Neither the public name nor the action suffix selects the result columns.
const id = { type: 'string' }
const read = {
  module: 'market', scopes: ['review'], action: 'market.read', grant: 'customer',
  access: 'read', inputSchema: object({}),
}
const history = { ...read, action: 'market.history', query: 'archive', inputSchema: object({ before: id }) }
const archive = object({
  token: id, next: id,
  items: { type: 'array', items: object({ status: { ...id, enum: ['new', 'done'] }, hidden: id }) },
}, ['token', 'items'])
const market = {
  output: object({ cart: object({ due: scalar }), archive }, []),
  review: object({}),
  view: {
    grants: ['customer', 'staff'],
    omit: ['archive.token'],
    groups: [{ path: 'archive.items' }],
    columns: [
      { path: 'cart.due', grant: 'customer' },
      { path: 'archive.next', grant: 'customer' },
      { path: 'archive.items[].status', grant: 'customer' },
      { path: 'archive.items[].hidden', grant: 'staff' },
    ],
  },
}
const store = (command) => taskContract('shop', { modules: { market }, commands: [read, command] })

test('a query uses only its declared projected root, grant and compiled input', () => {
  assert.equal(queryNames['market.history'], 'orderHistory')
  const { fields, access, queries } = store(history)
  assert.deepEqual(fields, { due: { type: 'number', optional: false } })
  assert.deepEqual(access, { read: 'read' })
  assert.deepEqual(queries, {
    orderHistory: {
      input: ['readonly before: string'],
      fields: {
        next: { type: 'string', optional: true },
        items: { type: 'readonly { readonly status: "new" | "done" }[]', optional: false },
      },
    },
  })
})

test('an unavailable action, wrong scope, grant or missing result cannot implement the query', () => {
  for (const change of [
    { query: undefined }, { query: 'missing' }, { access: 'write' },
    { scopes: ['public'] }, { grant: 'staff' }, { module: 'pulse' },
  ]) assert.throws(() => store({ ...history, ...change }), /market.history/)
})
