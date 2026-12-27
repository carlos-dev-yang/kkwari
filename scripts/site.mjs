import { createHash } from 'node:crypto'
import { dirname } from 'node:path'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { engines, manifest } from '../node/cores.mjs'
import { openLab } from '../node/lab.mjs'
import { workshop } from '../backend/booking.mjs'
import { schedule } from '../web/display.mjs'
import { exampleName, pageTitle, workshopEvent } from '../web/subject.mjs'

// Lab-only examples. The independent public site uses publication/.
const pool = engines()
const { session } = await openLab(pool, { scope: 'public', target: 'wasm' })
const { workshop: info } = await session.dispatch('workshop.read', { workshopId: workshop.workshopId })
await session.close()
pool.close()

const files = new Map()
for (const dir of ['runtime', 'web']) {
  for (const entry of readdirSync(dir, { recursive: true }).sort()) {
    if (!/\.(mjs|css|webp|svg)$/.test(entry) || entry === 'icons.svg') continue
    const key = dir + '/' + entry
    files.set(key, readFileSync(key))
  }
}
files.set('adapters/web.mjs', readFileSync('adapters/web.mjs'))
files.set('engine.wasm', readFileSync('dist/engine.wasm'))
// No fixture schema, backend request layout or private state in the UI binding.
// The plain document doesn't load the inspector's catalogue.
const binding = { wireId: manifest.wireId, profiles: manifest.profiles }
files.set('binding.mjs', 'export default ' + JSON.stringify(binding))
const catalogue = {
  outputSchema: manifest.outputSchema,
  commands: manifest.commands.map(({ action, description, scopes, inputSchema, module, access }) => ({
    action,
    description,
    scopes,
    inputSchema,
    module,
    access,
  })),
  modules: Object.fromEntries(
    Object.entries(manifest.modules).map(([id, m]) => [id, { edges: m.edges, output: m.output }]),
  ),
}
files.set(
  'manifest.mjs',
  "import binding from './binding.mjs'\nexport default {...binding,..." + JSON.stringify(catalogue) + '}',
)
const digest = createHash('sha256')
for (const [name, data] of files) digest.update(name).update(data)
const release = digest.digest('hex').slice(0, 16)
const base = '/assets/' + release + '/'
const save = (name, data) => {
  const path = 'dist/site' + name
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
}
for (const [name, data] of files) save(base + name, data)
const event = workshopEvent(info)
const escape = (val) =>
  String(val)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const tokens = {
  title: escape(info.title),
  startsAt: escape(info.startsAt),
  date: escape(schedule(info)),
  venue: escape(info.venue),
  seats: info.remainingSeats,
  workshopId: escape(info.workshopId),
  base,
  version: escape(manifest.engineVersion),
  protocol: manifest.profiles[0].profile.protocol,
  icons: readFileSync('web/icons.svg', 'utf8'),
  structured: JSON.stringify(event).replaceAll('<', '\\u003c'),
}
const template = (page, values) =>
  readFileSync('web/' + page + '.html', 'utf8').replace(/@@(\w+)@@/g, (_, key) => {
    if (!Object.hasOwn(values, key)) throw new Error('Unknown token ' + key)
    return values[key]
  })
save('/plain.html', template('plain', tokens))
for (const id of Object.keys(manifest.modules)) {
  const booking = id === 'booking',
    edition = id === 'edition'
  const values = {
    ...tokens,
    ...(booking ? {} : { title: '', date: '', venue: '', seats: '', startsAt: '' }),
    alternate: booking ? '<link rel="alternate" type="application/json" href="/workshop.json">' : '',
    event: booking ? '<script type="application/ld+json">' + tokens.structured + '</script>' : '',
    pageTitle: escape(pageTitle(id)),
    exampleName: booking || edition ? '' : escape(exampleName(id)),
    bookingHidden: booking ? '' : ' hidden',
    editionHidden: edition ? '' : ' hidden',
    generatedHidden: booking || edition ? ' hidden' : '',
  }
  save(booking ? '/index.html' : '/lab-shell/' + release + '/' + id + '.html', template('index', values))
}
save('/workshop.json', JSON.stringify(info))
writeFileSync('dist/release', release + '\n')
