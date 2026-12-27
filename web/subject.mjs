// Lab shells are not public search pages. Keep the initial example and
// client-side switches aligned even when JavaScript is disabled.
const labels = { edition: '리소그래프 인쇄 견적', vote: '포스터 색상 투표' }
export const exampleName = (id) => (Object.hasOwn(labels, id) ? labels[id] : id)
export const pageTitle = (id) =>
  id === 'booking' ? 'kkwari · Engine Lab' : exampleName(id) + ' · kkwari Engine Lab'
export const workshopEvent = (info) => ({
  '@context': 'https://schema.org',
  '@type': 'Event',
  name: info.title,
  startDate: info.startsAt,
  endDate: info.endsAt,
  location: { '@type': 'Place', name: info.venue },
  isAccessibleForFree: true,
})
