// Presentation only. Neither adapter computes totals, stock, availability
// or eligible actions. Machine readers retain exact integers and timestamps.
const suffix = {
  ko: { copy: '부', colour: '도', sheet: '장', impression: '회', pack: '팩', KRW: '원' },
  en: { copy: '', colour: '', sheet: '', impression: '', pack: '', KRW: ' KRW' },
}
const numbers = { ko: new Intl.NumberFormat('ko-KR'), en: new Intl.NumberFormat('en-US') }
const dates = Object.fromEntries(
  ['ko', 'en'].map((lang) => [
    lang,
    new Intl.DateTimeFormat(lang === 'ko' ? 'ko-KR' : 'en-GB', {
      timeZone: 'Asia/Seoul',
      dateStyle: 'long',
      timeStyle: 'short',
      hourCycle: 'h23',
    }),
  ]),
)
export function display(lang, unit, value) {
  if (unit === 'unixSeconds')
    return new Date(value * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' UTC'
  if (unit === 'time') return dates[lang].format(new Date(value)) + ' KST'
  if (unit === 'text' || unit === 'id' || unit === 'boolean') return String(value)
  if (unit === 'count') return numbers[lang].format(value)
  if (!Object.hasOwn(suffix[lang], unit)) throw TypeError('Expected a scalar display unit, got ' + unit)
  return numbers[lang].format(value) + suffix[lang][unit]
}
export function notice(doc) {
  if (!doc.demo) return ''
  return doc.lang === 'ko'
    ? '예시 데이터입니다. 주문과 예약은 받지 않습니다.'
    : 'Sample data only. Orders and bookings are unavailable.'
}
export function textBody(doc) {
  return [
    doc.summary,
    ...doc.paragraphs,
    ...doc.rows.map((row) =>
      doc.columns
        .map(({ name, unit, label }) => label + ' ' + display(doc.lang, unit, row[name]))
        .join(' · '),
    ),
    notice(doc),
  ]
    .filter(Boolean)
    .join('\n\n')
}
export function plainText(doc) {
  return [
    doc.title,
    doc.url,
    '',
    textBody(doc),
    '',
    ...doc.links.map((link) => link.title + ' — ' + link.url),
    ...doc.translations.map((link) => link.lang + ' — ' + link.url),
    '',
    doc.protocol + ' ' + doc.revision,
    '',
  ].join('\n')
}
