// Text for a terminal or a speech reader. No session, role or feature imports.
export function lines({ columns, rows, actions, code }) {
  const result = rows.map((row) =>
    columns.map(({ name, label }) => label + ' ' + String(row[name])).join(' · '),
  )
  if (code) result.push(code)
  return [...result, ...actions.map((offer) => offer.description)].join('\n')
}
