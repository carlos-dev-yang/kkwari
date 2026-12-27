import { useState } from 'react'
import { useKkwari } from '../adapters/react.mjs'
import { money, ink, step, message, choices, totalClass } from './format.mjs'

export function ReactQuote({ store, controls, fields }) {
  const view = useKkwari(store)
  // A new engine revision discards only the editor's local, unsubmitted text.
  return <Sheet key={view.stamp.revision} view={view} controls={controls} fields={fields} />
}

function Sheet({ view, controls, fields }) {
  const [dirty, setDirty] = useState(false)
  const { estimate: e, actions, printRun } = view
  const canEdit = actions.includes('press.estimate')
  return (
    <div className="sheet" data-revision={view.stamp.revision}>
      <form
        onInput={() => setDirty(true)}
        onSubmit={(event) => {
          event.preventDefault()
          controls.submit(event.currentTarget, view)
        }}
      >
        <h1>인쇄 조건</h1>
        <fieldset disabled={!canEdit}>
          <legend>인쇄 부수</legend>
          <div className="seg copies">
            <button type="button" aria-label="한 부 줄이기" onClick={(e) => step(e.currentTarget, false)}>
              −
            </button>
            <label>
              <input
                type="number"
                aria-label="인쇄 부수"
                name="copies"
                min={fields.copies.minimum}
                max={fields.copies.maximum}
                required
                defaultValue={printRun.copies}
              />{' '}
              부
            </label>
            <button type="button" aria-label="한 부 늘리기" onClick={(e) => step(e.currentTarget, true)}>
              ＋
            </button>
          </div>
        </fieldset>
        <fieldset disabled={!canEdit}>
          <legend>잉크 색상 수</legend>
          <div className="seg inks">
            {choices(fields.inks).map((n) => (
              <label key={n}>
                <input type="radio" name="inks" value={n} defaultChecked={printRun.inks === n} />
                <span>{n}도</span>
              </label>
            ))}
          </div>
        </fieldset>
        <button className="primary" disabled={!canEdit}>
          견적 계산
        </button>
      </form>
      <section className="bill" aria-live="polite" aria-label="견적 결과">
        {e && (
          <>
            <h2>예상 합계</h2>
            <strong className={totalClass(e.totalKrw)}>{money(e.totalKrw)}</strong>
            <dl className="costs">
              <dt>인쇄비</dt>
              <dd>{money(e.printKrw)}</dd>
              <dt>잉크비</dt>
              <dd>{money(e.inkKrw)}</dd>
            </dl>
            <dl className="specs">
              <dt>용지</dt>
              <dd>{e.sheets}장</dd>
              <dt>인쇄 횟수</dt>
              <dd>{e.impressions}회</dd>
              <dt>잉크</dt>
              <dd>{ink(e)}</dd>
            </dl>
          </>
        )}
        {message(view) && <p className="message">{message(view)}</p>}
        {dirty && e && <p className="message">바뀐 조건으로 견적을 다시 계산해 주세요.</p>}
        {actions.includes('press.save') && (
          <button className="secondary" disabled={dirty} onClick={() => controls.invoke('press.save', view)}>
            견적 보관
          </button>
        )}
        {actions.includes('press.status') && (
          <button className="secondary" onClick={() => controls.invoke('press.status', view)}>
            보관 결과 확인
          </button>
        )}
      </section>
    </div>
  )
}
