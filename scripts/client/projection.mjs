// Derive presentation types from the Rust catalogue for both consumers and the reference app.
export const quote = JSON.stringify
export const member = (key, { type, optional }) => 'readonly ' + key + (optional ? '?: ' : ': ') + type

function scalar(schema, path) {
  if (schema?.type === 'integer') return 'number'
  if (schema?.type === 'boolean') return 'boolean'
  if (schema?.type === 'string') return schema.enum?.map((s) => quote(s)).join(' | ') ?? 'string'
  throw Error('Expected a scalar at ' + path)
}

// See engine/src/view.rs. Scalar leaves use the final path component.
// Ungrouped items expand to multiple rows. Empty lists can leave just the
// shared cells. A named group instead occupies a cell even when it is empty.
export function project({ view, output, review }, required, additional = []) {
  const permitted = [...required, ...additional]
  const visible = view.columns.filter((c) => permitted.includes(c.grant))
  const roots = new Set(visible.map(({ path }) => path.split(/[.\[]/, 1)[0]))
  const shared = visible.some((c) => !c.path.includes('[].'))
  const fields = {}
  const groups = new Map()
  let repeated = false
  for (const { path, grant } of visible) {
    let schema = { properties: { ...output.properties, ...review.properties } }
    let optional = roots.size > 1
    const [list, leaf] = path.split('[].')
    for (const key of list.split('.')) {
      if (schema?.required && !schema.required.includes(key)) optional = true
      schema = schema?.properties?.[key]
    }
    const name = path.split('.').at(-1)
    const guarded = !required.includes(grant)
    if (!leaf) {
      fields[name] = { type: scalar(schema, path), optional: optional || guarded }
      continue
    }
    let item = schema?.items
    for (const key of leaf.split('.')) item = item?.properties?.[key]
    const type = scalar(item, path)
    if (!view.groups?.length) {
      repeated = true
      fields[name] = { type, optional: optional || guarded || shared }
      continue
    }
    if (!view.groups.some((g) => g.path === list)) throw Error('Missing group for ' + path)
    const group = groups.get(list) ?? { cells: [], optional: true }
    group.optional &&= optional || guarded
    group.cells.push(member(name, { type, optional: guarded }))
    groups.set(list, group)
  }
  for (const [list, { cells, optional }] of groups) {
    fields[list.split('.').at(-1)] = { type: 'readonly { ' + cells.join('; ') + ' }[]', optional }
  }
  return { fields, repeated }
}

export function parameters({ action, inputSchema }) {
  return Object.entries(inputSchema.properties).map(([key, schema]) =>
    member(key, { type: scalar(schema, action + '.' + key), optional: !inputSchema.required.includes(key) }),
  )
}
