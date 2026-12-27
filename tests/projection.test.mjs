// Rust view::Binding::project can emit a shared-only row for an empty list.
// A named group with no permitted children must not even disclose its length.
import assert from 'node:assert/strict'
import test from 'node:test'
import { project } from '../packages/kkwari/projection.mjs'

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

test('list members inherit optionality from the item path independently of the list', () => {
  const items = object({
    quantity: scalar,
    note: { type: 'string' },
    supplier: object({ ranking: scalar }),
    totals: object({ tax: scalar, net: scalar }, ['net']),
  }, ['quantity', 'totals'])
  const columns = ['quantity', 'note', 'supplier.ranking', 'totals.tax', 'totals.net']
    .map((name) => ({ path: 'basket.products[].' + name, grant: 'public' }))
  const spec = {
    output: object({ basket: object({ products: { type: 'array', items } }) }, []),
    review: object({}),
    view: { columns },
  }
  assert.deepEqual(project(spec, ['public']).fields, {
    quantity: { type: 'number', optional: false },
    note: { type: 'string', optional: true },
    ranking: { type: 'number', optional: true },
    tax: { type: 'number', optional: true },
    net: { type: 'number', optional: false },
  })
  spec.view.groups = [{ path: 'basket.products' }]
  assert.deepEqual(project(spec, ['public']).fields.products, {
    type: 'readonly { readonly quantity: number; readonly note?: string; readonly ranking?: number; readonly tax?: number; readonly net: number }[]',
    optional: false,
  })
  // Even when the list can be absent, required cells are present in every item.
  spec.output.properties.basket.required = []
  const products = project(spec, ['public']).fields.products
  assert.equal(products.optional, true)
  assert.match(products.type, /readonly quantity: number/)
})
