// Present what the authorized view already says. No tallying, permission
// lookup, deadline comparison, local vote state or input normalization.
import { guidance } from '#kkwari-interface'
import { clockText } from './shell.mjs'
export function ballot(view) {
  const poll = view.rows[0]
  return {
    poll,
    cast: view.actions.find((a) => a.action === 'gallery.cast'),
    retry: guidance(view).retry,
    status: !poll
      ? view.code === 'RECONNECTING'
        ? '최신 집계를 다시 받고 있습니다.'
        : '집계를 표시할 수 없습니다.'
      : !poll.open
        ? '투표 마감'
        : poll.timed
          ? clockText(poll.remaining)
          : '시간 제한 없음',
  }
}
export function label(p, w) {
  const selected = p.choice === w.sku
  const lead = w.leader ? (p.leaders > 1 ? '공동 1위' : '1위') : ''
  return selected ? [lead, '내 선택'].filter(Boolean).join(' · ') : lead
}
