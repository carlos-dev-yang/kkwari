import { ballot } from './ballot.mjs'
import { reactScreen } from '../../adapters/screen/react.mjs'
import { start, clockText, titleFor, caption } from './shell.mjs'
function Countdown({ poll }) {
  if (!poll.open) return <strong className="closed">투표 마감</strong>
  return (
    <div className="time" role="timer">
      <svg viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="20" cy="20" r="18" />
        <path d="M20 9v11l9 5" />
      </svg>
      {poll.timed ? (
        <div>
          <b>{clockText(poll.remaining)}</b>
          <span>남은 시간</span>
        </div>
      ) : (
        <strong>시간 제한 없음</strong>
      )}
    </div>
  )
}
function Vote({ view, send }) {
  const { poll: p, cast, retry, status } = ballot(view)
  if (!p)
    return (
      <p className="wait">
        {status}
        {retry && <button onClick={() => send(retry)}>다시 확인</button>}
      </p>
    )
  return (
    <>
      <section className="heading">
        <div>
          <h1>{titleFor(p)}</h1>
          <p>{caption(p)}</p>
        </div>
        <Countdown poll={p} />
      </section>
      <div className="choices">
        {p.works.map((work) => {
          const selected = work.sku === p.choice
          return (
            <article key={work.sku} data-sku={work.sku} aria-labelledby={'art-' + work.sku}>
              <div className={'art art-' + work.sku} role="img" aria-label={work.title} />
              <div className="details">
                <div className="line">
                  <h2 id={'art-' + work.sku}>{work.title}</h2>
                  <span>{work.votes}표</span>
                </div>
                <progress max="100" value={work.percent} aria-label={work.title + ' 득표율'} />
                {p.open ? (
                  <button
                    type="button"
                    className={selected ? 'select primary' : 'select'}
                    aria-pressed={selected}
                    disabled={!cast || selected}
                    onClick={() => send(cast, { sku: work.sku })}
                  >
                    {selected ? (
                      <>
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="m3 12 6 6L21 6" />
                        </svg>
                        내 선택
                      </>
                    ) : (
                      '투표하기'
                    )}
                  </button>
                ) : (
                  <div className={'score' + (work.leader ? ' lead' : '')}>
                    <strong>{work.percent}%</strong>
                    {work.leader ? <span>{p.leaders > 1 ? '공동 1위' : '1위'}</span> : null}
                    {selected ? <span>내 선택</span> : null}
                  </div>
                )}
              </div>
            </article>
          )
        })}
      </div>
      {retry && (
        <button className="retry" onClick={() => send(retry)}>
          처리 결과 확인
        </button>
      )}
    </>
  )
}
start(reactScreen(Vote), { vue: () => import('./vote-list.mjs'), dom: () => import('./vote-compact.mjs') })
