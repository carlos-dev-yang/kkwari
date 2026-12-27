// Five independent loopback test hosts behind the very same reader bundle.
// A real application provides an authenticated request context and its own
// backend. No browser role switch, user-agent predicate or forwarded credential.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startCatalogue } from '../../server/catalogue.mjs'
import { viewBridge } from '../../server/views.mjs'
import { active, engines, manifest } from '../../node/cores.mjs'
import { createHost, serviceEffects } from '../../runtime/host.mjs'
import { openController } from '../../runtime/bind.mjs'
import { offerFor } from '../../runtime/controller.mjs'
import { openPublished } from '../../adapters/published.mjs'
import { compilePlan } from '../../publication/plan.mjs'
import { reader } from '../../publication/source.mjs'
import { site } from '../../publication/site.mjs'
import { listen } from '../../publication/http.mjs'
import { decodeInput } from '../../publication/input.mjs'
import { readers } from './serve.mjs'
import { withTitles } from './titles.mjs'
const titled = withTitles(manifest)

export async function demo({ base = 0, target = 'native', beforeRequest, database } = {}) {
  const dir = database ? null : mkdtempSync(join(tmpdir(), 'kkwari-view-'))
  const file = database ?? join(dir, 'prices.sqlite')
  const resources = []
  const keep = (r) => {
    resources.unshift(r)
    return r
  }
  const close = async () => {
    const errors = []
    for (const r of resources.splice(0)) {
      try {
        await r.close()
      } catch (e) {
        if (e.code !== 'ENGINE_STOPPED') errors.push(e)
      }
    }
    if (dir) rmSync(dir, { recursive: true, force: true })
    if (errors.length) throw new AggregateError(errors, 'Failed to close example resources')
  }
  try {
    // The backend sends only a committed version, never another actor's row.
    // Subscribe before the first action. Catch changes that cross a page load.
    const observers = new Set()
    let latest
    function follow(owner) {
      observers.add(owner)
      return {
        controller: owner.controller,
        observe: owner.observe,
        close() {
          observers.delete(owner)
          return owner.close()
        },
      }
    }
    const publicApi = keep(await startCatalogue({ file, scope: 'public' }))
    const account = keep(await startCatalogue({ file, scope: 'review', beforeRequest }))
    const pricing = keep(
      await startCatalogue({
        file,
        purpose: 'pricing',
        scope: 'review',
        onChange(change) {
          latest = change
          for (const item of observers) item.invalidate(change).catch(() => item.close())
        },
      }),
    )
    const pool = keep(engines())
    const plan = compilePlan()
    const reads = keep(reader(plan, publicApi.connection, target))
    const pages = keep(
      await listen((origin) => site(plan, reads, { mode: 'request', origin }), { port: base, decodeInput }),
    )
    const url = pages.url + '/print/'
    const published = async (signal) => {
      const start = latest
      const p = await openPublished(url, { signal })
      const owner = follow(p)
      try {
        if (latest !== start) await p.invalidate(latest)
        return owner
      } catch (e) {
        await owner.close()
        throw e
      }
    }
    function live({ connection }, module, scope, grants, writes, action, input) {
      const perform = serviceEffects(connection.url, { authorization: 'Bearer ' + connection.key })
      return async (signal) => {
        const owner = await openController(createHost({ core: pool.create(target), perform }), titled, {
          module,
          grants,
          scope,
          profile: { ...active, writes },
          signal,
        })
        const live = follow(owner)
        const { controller: c } = owner
        try {
          if (latest) await owner.invalidate(latest)
          // Only the host starts a read. No UI lifecycle callback sends it.
          const offer = offerFor(c, { revision: c.getSnapshot().revision, action })
          if (offer.access !== 'read') throw Error('Unsafe initial action')
          await c.send(offer, input)
          return live
        } catch (e) {
          await live.close()
          throw e
        }
      }
    }
    const quote = ['press.estimate', { copies: 101, inks: 2 }]
    const hosts = {
      published,
      visitor: live(publicApi, 'press', 'public', [], false, ...quote),
      personal: live(account, 'press', 'review', ['owner'], true, ...quote),
      purchasing: live(publicApi, 'press', 'review', ['sourcing'], false, ...quote),
      pricing: live(pricing, 'rates', 'review', ['pricing'], true, 'rates.read', { vendorId: 'b' }),
    }
    const urls = { original: url },
      lifetimes = {},
      contexts = {}
    // The real application owns identity changes. This hook is in-process
    // only. The browser cannot select its own identity or a different role.
    function assign(slot, name) {
      if (!Object.hasOwn(hosts, name)) throw Error('Unknown demo binding')
      lifetimes[slot]?.abort()
      const life = new AbortController()
      lifetimes[slot] = life
      contexts[slot] = Object.freeze({ signal: life.signal, open: () => hosts[name](life.signal) })
    }
    const authorize = (name) => assign('visitor', name)
    let index = 0
    for (const name of Object.keys(hosts)) {
      assign(name, name)
      const app = keep(
        await readers(
          url,
          base ? base + ++index : 0,
          viewBridge(() => contexts[name]),
        ),
      )
      urls[name] = app.url + '/'
    }
    return {
      urls,
      close,
      file,
      authorize,
      revoke: (name) => lifetimes[name].abort(),
      calls: { account: account.calls, pricing: pricing.calls, public: publicApi.calls },
    }
  } catch (e) {
    await close()
    throw e
  }
}

export async function startDemo() {
  const database = process.env.KKWARI_DEMO_DB
  const app = await demo({ base: Number(process.env.PORT ?? 4210), database })
  console.log('kkwari · 독립된 로컬 예제 환경입니다.', database ? '단가와 영수증은 지정한 DB에 보존됩니다.' : '모든 단가와 영수증은 종료 시 삭제됩니다.')
  for (const [name, url] of Object.entries(app.urls)) console.log(name, url)
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, app.close)
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) await startDemo()
