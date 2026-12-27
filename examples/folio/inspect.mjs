// Lazy, alternative read-only renderer. It subscribes to the same frozen
// snapshot as React and never opens a second engine or a REST connection.
import { createApp, h } from 'vue'
import { useKkwari } from '../../adapters/vue.mjs'
export function mount(el, controller, log) {
  const app = createApp({
    setup() {
      const store = useKkwari(controller)
      return () => {
        const v = store.value
        if (!v.revision) return h('p', '연결이 종료되었습니다.')
        const cell = (tag, text) => h(tag, String(text ?? '—'))
        return h('section', { class: 'inspect', 'data-revision': v.revision }, [
          h(
            'p',
            'React 화면과 같은 연결을 Vue로 읽고 있습니다. 프레임은 이 탭의 전달 순서입니다. 동작 버전은 명령이 유효한 범위이고, 반영 순번은 Go가 저장한 변경 순서입니다.',
          ),
          h('h3', '지금 허용된 동작'),
          h(
            'div',
            { class: 'action-list' },
            v.actions.map((a) => h('code', { key: a.action }, a.action)),
          ),
          h('details', [h('summary', '현재 화면 데이터'), h('pre', JSON.stringify(v.rows[0], null, 2))]),
          h('h3', '최근 전달 기록'),
          h('table', { class: 'trace' }, [
            h(
              'thead',
              h(
                'tr',
                ['시각', '프레임', '동작 버전', '반영 순번', '상태', '동작 수'].map((text) =>
                  cell('th', text),
                ),
              ),
            ),
            h(
              'tbody',
              log.map((item) =>
                h(
                  'tr',
                  { key: item.number },
                  Object.values(item).map((text) => cell('td', text)),
                ),
              ),
            ),
          ]),
        ])
      }
    },
  })
  app.mount(el)
  return () => app.unmount()
}
