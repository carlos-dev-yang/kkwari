const parts = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
function korean(iso) {
  return Object.fromEntries(parts.formatToParts(new Date(iso)).map((p) => [p.type, p.value]))
}
export function clock(iso) {
  const p = korean(iso)
  return p.hour + ':' + p.minute
}
export function schedule({ startsAt, endsAt }) {
  const p = korean(startsAt)
  return (
    p.year +
    '년 ' +
    p.month +
    '월 ' +
    p.day +
    '일 (' +
    p.weekday +
    ') ' +
    clock(startsAt) +
    '–' +
    clock(endsAt)
  )
}
