// Opt in explicitly. Module order is the first appearance of each module.
// Return the lazy import promise. The Worker receives generated slot names
// and the session settings checked against its own Rust catalogue.
export const pages = [
  { slot: 'shop', module: 'market', title: '프린트 스토어', load: () => import('../examples/folio/shop.jsx') },
  { slot: 'feed', module: 'social', title: '피드', load: () => import('../examples/folio/feed.jsx') },
  { slot: 'live', module: 'pulse', title: '라이브 리포트', load: () => import('../examples/folio/live.jsx') },
  { slot: 'vote', module: 'gallery', title: '관객 투표', load: () => import('../examples/gallery/vote.jsx') },
  { slot: 'shared', module: 'gallery', title: '하나의 투표, 세 화면', load: () => import('./shared/app.mjs') },
  { slot: 'host', module: 'gallery', title: '투표 진행실', load: () => import('../examples/gallery/host.mjs') },
  { slot: 'wall', module: 'gallery', title: '전광판', load: () => import('../examples/gallery/wall.mjs') },
]

// Keep this selection in step with the actual panels in room.jsx.
export const room = {
  slots: ['shop', 'live', 'feed'],
  title: '라이브 룸',
  load: () => import('./room.jsx').then(({ mount }) => mount((slot) => pageFor(slot).title)),
}

export const pageFor = (slot) => slot === 'room' ? room : pages.find((page) => page.slot === slot)

// By default the initial and automatic reads both use <module>.read with {}.
export const sessions = {
  pulse: {
    input: { minutes: 1 },
    refresh: 'pulse.tick',
    streamControls: ['pulse.pause', 'pulse.read', 'pulse.tick'],
  },
  gallery: { stableBy: 'turn' },
}
