// Standard release checks. Elapsed-time and latency tests remain opt-in.
export const proofs = Object.freeze([
  'headless',
  'history-query',
  'catalogue',
  'boot',
  'product',
  'version',
  'cache',
  'boundary',
  'layout',
  'offline',
  'journey',
  'history',
  'query-sdk',
  'panels',
  'gallery',
  'switch',
  'burst',
  'delayed',
  'read-loss',
  'concurrent',
  'receipts',
  'restart',
  'terms',
  'link',
  'access',
  'confirm',
  'handoff',
  'summary',
  'author-consumer',
  'lifetime',
  'authority',
  'session',
])
export const headlessGroups = Object.freeze(['headless', 'history-query', 'catalogue'])
const additional = Object.freeze(['kit', 'sdk-compat', 'compatibility', 'silence', 'latency', 'idle'])
export const release = Object.freeze([...proofs, ...additional])
export function selectGroups(selected) {
  const names = selected.length ? selected : proofs
  if (new Set(names).size !== names.length) throw Error('Select each test only once')
  for (const name of names)
    if (!release.includes(name)) throw Error('Unknown test ' + name)
  return names
}
