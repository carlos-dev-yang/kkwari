// Local reference backend, deliberately separate from the engine process and lab fixtures.
// No UI, JS pricing code, client-provided identity or public HTTP listener.
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { readBody } from './io.mjs'
import { priceEditor } from './rates.mjs'
import { bookingService } from '../backend/booking.mjs'

const fact = (data) => ({ kind: 'fact', api: 1, data })
const fail = (code) => ({ kind: 'failure', code })

function catalogue(file, scope, readOnly, purpose, onChange) {
  if (readOnly && scope !== 'public') throw new Error('A read-only file requires the public role')
  const db = new DatabaseSync(file, { readOnly })
  if (!readOnly)
    db.exec(`
    PRAGMA busy_timeout=3000;
    PRAGMA journal_mode=WAL;
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS pricebook(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS offers(
      vendorId TEXT PRIMARY KEY, inventory INTEGER NOT NULL CHECK(inventory BETWEEN 0 AND 1000000),
      unitKrw INTEGER NOT NULL CHECK(unitKrw BETWEEN 1 AND 10000000),
      deliveryKrw INTEGER NOT NULL CHECK(deliveryKrw BETWEEN 0 AND 1000000)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS saved(
      reference TEXT PRIMARY KEY, revision INTEGER NOT NULL, copies INTEGER NOT NULL,
      inks INTEGER NOT NULL, offers TEXT NOT NULL, createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) STRICT;
    INSERT INTO offers SELECT * FROM (VALUES ('b',5,1000,1300),('a',8,1400,500),('c',1,1200,0),('d',0,10,0))
        WHERE NOT EXISTS(SELECT 1 FROM pricebook);
    INSERT OR IGNORE INTO pricebook VALUES(1,1);
    CREATE TRIGGER IF NOT EXISTS repriced AFTER UPDATE ON offers BEGIN UPDATE pricebook SET revision=revision+1; END;
    CREATE TRIGGER IF NOT EXISTS added AFTER INSERT ON offers BEGIN UPDATE pricebook SET revision=revision+1; END;
    CREATE TRIGGER IF NOT EXISTS removed AFTER DELETE ON offers BEGIN UPDATE pricebook SET revision=revision+1; END;
    COMMIT;
  `)
  if (purpose === 'pricing') return priceEditor(db, onChange)
  if (scope === 'public') db.exec('PRAGMA query_only=ON;')
  const version = db.prepare('SELECT revision FROM pricebook')
  const offers = db.prepare('SELECT vendorId,inventory,unitKrw,deliveryKrw FROM offers ORDER BY vendorId')
  const receipt = db.prepare('SELECT reference,revision,copies,inks FROM saved WHERE reference=?')
  const save = db.prepare('INSERT INTO saved(reference,revision,copies,inks,offers) VALUES(?,?,?,?,?)')
  // Unconfirmed offers expire with this process. Only confirmed user data is durable.
  const drafts = new Map()
  function execute({ action, input }) {
    const { reference, copies, inks, revision } = input
    if (action === 'press.estimate') {
      if (scope === 'public') {
        const { revision } = version.get()
        return fact({ reference: 'public-' + revision, copies, inks, revision, offers: offers.all() })
      }
      const draft = { reference: randomUUID(), copies, inks, revision: version.get().revision }
      if (drafts.size >= 2048) drafts.delete(drafts.keys().next().value)
      drafts.set(draft.reference, draft)
      return fact({ ...draft, offers: offers.all() })
    }
    if (scope !== 'review') return fail('FORBIDDEN')
    const row = receipt.get(reference)
    if (action === 'press.status') return row ? fact({ ...row, saved: true }) : fail('NOT_FOUND')
    if (action !== 'press.save') return fail('FORBIDDEN')
    const offer = row ?? drafts.get(reference)
    if (!offer || offer.copies !== copies || offer.inks !== inks || offer.revision !== revision)
      return fail('MISMATCHED_INPUT')
    if (!row) {
      if (revision !== version.get().revision) return fail('STALE_RESOURCE')
      save.run(reference, revision, copies, inks, JSON.stringify(offers.all()))
    }
    return fact({ ...offer, saved: true })
  }
  return {
    drafts: () => drafts.size,
    transaction(request) {
      db.exec(request.action === 'press.save' ? 'BEGIN IMMEDIATE' : 'BEGIN')
      try {
        const result = execute(request)
        db.exec('COMMIT')
        if (request.action === 'press.save' && result.data?.saved) drafts.delete(request.input.reference)
        return result
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    },
    close: () => db.close(),
  }
}

export async function startCatalogue({
  file = ':memory:',
  scope = 'review',
  readOnly = false,
  purpose = 'quotes',
  onChange,
  afterCommit,
  beforeRequest,
} = {}) {
  if (!['public', 'review'].includes(scope)) throw new Error('Unrecognized server role')
  if (purpose !== 'quotes' && !(purpose === 'pricing' && scope === 'review' && readOnly === false))
    throw Error('Invalid service purpose')
  const store = catalogue(file, scope, readOnly, purpose, onChange)
  const workshop = scope === 'public' ? bookingService() : null
  const key = randomUUID()
  const calls = []
  const server = createServer(async (req, res) => {
    const send = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    if (req.url !== '/prices' || req.method !== 'POST') return send(404, fail('NOT_FOUND'))
    if (req.headers.authorization !== 'Bearer ' + key) return send(403, fail('FORBIDDEN'))
    try {
      const request = await readBody(req, 8192, 'effect')
      const allowed =
        purpose === 'pricing'
          ? ['rates.read', 'rates.change', 'rates.status']
          : scope === 'public'
            ? ['press.estimate', 'workshop.read']
            : ['press.estimate', 'press.save', 'press.status']
      if (!allowed.includes(request.action)) return send(403, fail('FORBIDDEN'))
      if (calls.length === 128) calls.shift()
      calls.push({ action: request.action, at: performance.now() })
      // Only in-process tests can inject transport conditions, never client JSON.
      if (beforeRequest) await beforeRequest(request, res)
      if (res.destroyed || res.writableEnded) return
      const result =
        request.action === 'workshop.read'
          ? workshop.handle({ user: 'visitor', scope }, request)
          : store.transaction(request)
      if (
        (request.action === 'press.save' && result.data?.saved) ||
        (request.action === 'rates.change' && result.data?.applied)
      )
        afterCommit?.(res)
      if (!res.destroyed) send(200, result)
    } catch (error) {
      if (error.diagnostic) return send(400, { error: error.code, diagnostic: error.diagnostic })
      send(error.code === 'INVALID_INPUT' ? 400 : 503, fail('UNAVAILABLE'))
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const connection = { url: 'http://127.0.0.1:' + server.address().port + '/prices', key, scope }
  return {
    connection,
    calls,
    drafts: store.drafts,
    async close() {
      await new Promise((resolve) => server.close(resolve))
      store.close()
    },
  }
}

// The ephemeral port and key only cross the parent-child IPC pipe.
export async function spawnCatalogue(options) {
  const child = fork(new URL('./prices-worker.mjs', import.meta.url), [], {
    execArgv: [],
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  })
  const exit = once(child, 'exit')
  child.send(options)
  try {
    const connection = await Promise.race([
      once(child, 'message', { signal: AbortSignal.timeout(10000) }).then(([data]) => data),
      exit.then(() => {
        throw new Error('Catalogue failed to start')
      }),
    ])
    return {
      connection,
      pid: child.pid,
      async close() {
        if (child.connected) child.disconnect()
        await exit
      },
    }
  } catch (e) {
    child.kill()
    throw e
  }
}
