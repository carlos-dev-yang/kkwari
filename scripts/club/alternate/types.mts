import { startKkwari, type Inputs } from './dist/kkwari/index.mjs'

const owner = await startKkwari({ lang: 'en' })
const { controller } = owner
const actor: string | undefined = owner.actor
// @ts-expect-error identity is determined by the authenticated Worker
owner.actor = 'guest'
// @ts-expect-error a manual HTTP lookup has no real-time feed
owner.connection
const { bins, tally } = controller.getSnapshot()
const total: number | undefined = tally?.rows[0]?.tallyCount
const read = bins?.actions[0]
if (read) {
  const reply = await controller.send(read, { itemId: 'bolt' })
  const amount: number | undefined = reply.rows[0]?.available
  // @ts-expect-error auditor is outside this host's ceiling
  reply.rows[0]?.itemId
  // @ts-expect-error tally input cannot be used with a bins offer
  await controller.send(read, { amount: 7 })
  // @ts-expect-error the caller cannot choose the request actor
  await controller.send(read, { itemId: 'bolt', actor: 'guest' })
}
// @ts-expect-error the anonymous sibling cannot clear
const action: keyof Inputs = 'tally.clear'
const override = { lang: 'en', grants: ['clerk'] } as const
// @ts-expect-error the host supplies authority even when a variable is passed
await startKkwari(override)
// @ts-expect-error the Worker authenticates the actor
await startKkwari({ lang: 'en', actor: 'guest' })
