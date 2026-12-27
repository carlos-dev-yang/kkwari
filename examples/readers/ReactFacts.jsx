import { useState } from 'react'
import { fields } from './fields.mjs'
import { createRoot } from 'react-dom/client'
import { useKkwari } from '../../adapters/react.mjs'
import { display } from '../../publication/render/format.mjs'

function Items({ list }) {
  const [open, setOpen] = useState(false)
  return (
    <details data-list={list.name} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{list.title}</summary>
      {open && (
        <ol>
          {list.entries().map((cells, i) => (
            <li data-item="" key={i}>
              <dl>
                {cells.map((c) => (
                  <div key={c.name}>
                    <dt>{c.label}</dt>
                    <dd data-cell={c.name}>{c.value}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ol>
      )}
    </details>
  )
}

export function Facts({ store }) {
  const doc = useKkwari(store)
  const { scalars, lists } = fields(doc)
  return (
    <div className="records" data-revision={doc.revision}>
      {doc.rows.map((row, i) => (
        <div key={i} className="record">
          <h3>{doc.rows.length === 1 ? '결과' : '예시 ' + String(i + 1).padStart(2, '0')}</h3>
          <dl>
            {scalars.map(({ name, label, unit }) => (
              <div key={name} data-field={name}>
                <dt>{label}</dt>
                <dd>{display(doc.lang, unit, row[name])}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
      {lists.map((list) => (
        <Items key={list.name} list={list} />
      ))}
    </div>
  )
}

export function mount(element, store) {
  const root = createRoot(element)
  root.render(<Facts store={store} />)
  return () => root.unmount()
}
