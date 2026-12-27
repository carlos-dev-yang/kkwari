import { fields } from './fields.mjs'
import { createApp, h, ref } from 'vue'
import { useKkwari } from '../../adapters/vue.mjs'
import { display } from '../../publication/render/format.mjs'

const Items = {
  props: ['list'],
  setup(props) {
    const open = ref(false)
    return () => {
      const list = props.list
      return h(
        'details',
        {
          'data-list': list.name,
          onToggle: (e) => {
            open.value = e.currentTarget.open
          },
        },
        [
          h('summary', list.title),
          open.value &&
            h(
              'table',
              { 'aria-label': list.title },
              list.entries().map((cells) =>
                h(
                  'tbody',
                  { 'data-item': '' },
                  cells.map((c) =>
                    h('tr', { key: c.name }, [
                      h('th', { scope: 'row' }, c.label),
                      h('td', { 'data-cell': c.name }, c.value),
                    ]),
                  ),
                ),
              ),
            ),
        ],
      )
    }
  },
}

export function mount(element, store) {
  const app = createApp({
    setup() {
      const view = useKkwari(store)
      return () => {
        const doc = view.value
        if (!doc.rows.length) return null
        const { scalars, lists } = fields(doc)
        const table = h(
          'table',
          { 'data-revision': doc.revision, 'aria-label': doc.page?.title ?? '세부 내역' },
          [
            h(
              'thead',
              h('tr', [
                h('th', { scope: 'col' }, '항목'),
                ...doc.rows.map((_, i) =>
                  h(
                    'th',
                    { scope: 'col' },
                    doc.rows.length === 1 ? '결과' : '예시 ' + String(i + 1).padStart(2, '0'),
                  ),
                ),
              ]),
            ),
            h(
              'tbody',
              scalars.map(({ name, label, unit }) =>
                h('tr', { 'data-field': name }, [
                  h('th', { scope: 'row' }, label),
                  ...doc.rows.map((row) => h('td', display(doc.lang, unit, row[name]))),
                ]),
              ),
            ),
          ],
        )
        return lists.length ? [table, ...lists.map((list) => h(Items, { key: list.name, list }))] : table
      }
    },
  })
  app.mount(element)
  return () => app.unmount()
}
