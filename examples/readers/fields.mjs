import { display } from '../../publication/render/format.mjs'

// Only use columns supplied by the controller. A named list belongs to a
// single snapshot, with its own independent set of visible fields and rows.
export function fields(doc) {
  const scalars = [],
    lists = []
  for (const column of doc.columns) {
    if (column.unit !== 'rows') {
      scalars.push(column)
      continue
    }
    const { name, label, columns } = column
    const rows = doc.rows[0][name]
    lists.push({
      name,
      title: label + ' · ' + rows.length + (doc.lang === 'ko' ? '건' : ''),
      entries: () =>
        rows.map((row) =>
          columns.map((c) => ({
            name: c.name,
            label: c.label,
            value: display(doc.lang, c.unit, row[c.name]),
          })),
        ),
    })
  }
  return { scalars, lists }
}
