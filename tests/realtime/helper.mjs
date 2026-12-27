import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { startGallery } from '../../server/gallery/site.mjs'
import { buildGo } from '../../server/folio/go.mjs'
import { openNodeStream } from '../../node/live-link.mjs'

export async function until(predicate, why, timeout = 5000) {
  const end = performance.now() + timeout
  while (!predicate()) {
    if (performance.now() >= end) throw Error('Not observed: ' + why)
    await delay(8)
  }
}

export const row = (c) => c.getSnapshot().rows[0]
export const offer = (c, verb) => c.getSnapshot().actions.find((a) => a.action === 'gallery.' + verb)
export function send(c, verb, input = {}) {
  const op = offer(c, verb)
  if (!op) throw Error('Missing ' + verb + ': ' + JSON.stringify(c.getSnapshot()))
  return c.send(op, input)
}

let bin
export async function demo(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'gallery-')),
    file = join(dir, 'db.json'),
    events = [],
    clients = []
  let service
  t.after(async () => {
    for (const c of clients) c.close()
    await service?.close()
    rmSync(dir, { recursive: true, force: true })
  })
  service = await startGallery({
    bin: (bin ??= buildGo()),
    file,
    headless: true,
    trace: (e) => events.push(e),
    ...options,
  })
  const logs = []
  async function connect(actor, transport, opts = {}) {
    const base = actor === 'curator' ? '/host' : actor === 'wall' ? '/wall' : '/vote'
    const client = await openNodeStream({
      origin: service.urls[actor],
      base,
      transport,
      backoff: 20,
      trace: (e) => logs.push({ ...e, actor, transport }),
      ...opts,
    })
    clients.push(client)
    return client.controller
  }
  return {
    ...service,
    events,
    logs,
    connect,
    file,
    db: () => JSON.parse(readFileSync(file + '.gallery', 'utf8')),
  }
}
