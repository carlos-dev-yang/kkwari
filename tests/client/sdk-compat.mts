// Standalone consumers must type check together, including the private
// nominal symbol on Offer. Compiling a second copy of the types breaks this.
import {
  startKkwari, startRelay, KkwariError, RelayError, readers, type Reader,
} from '../../client/sdk.mjs'
import * as oldStream from '../../adapters/relay-stream.mjs'
import * as stream from '../../adapters/kkwari-stream.mjs'
import { useKkwari as useReact, useRelay as oldReact } from '../../adapters/react.mjs'
import { useKkwari as useVue, useRelay as oldVue } from '../../adapters/vue.mjs'

// Only value exports of the declarations may be available as ESM imports.
type Equal<A, B> = [A, B] extends [B, A] ? true : false
type Check<T extends true> = T
type BrowserNames = 'KkwariError' | 'RelayError' | 'confirmed' | 'guidance' | 'readers' | 'startKkwari' | 'startRelay'
type StreamNames = 'KkwariError' | 'RelayError' | 'openApp' | 'openRealtime' | 'openStream' |
  'openWorkerStream' | 'streamProtocol' | 'viewProtocol'
type HookNames = 'useKkwari' | 'useRelay'
type PublicSDK = Check<Equal<keyof typeof import('../../client/sdk.mjs'), BrowserNames>>
type CurrentStream = Check<Equal<keyof typeof stream, StreamNames>>
type PreviousStream = Check<Equal<keyof typeof oldStream, StreamNames>>
type ReactHooks = Check<Equal<keyof typeof import('../../adapters/react.mjs'), HookNames>>
type VueHooks = Check<Equal<keyof typeof import('../../adapters/vue.mjs'), HookNames>>

const current: typeof startKkwari = startRelay
const previous: typeof startRelay = startKkwari
const error: KkwariError = new oldStream.RelayError('CLOSED')
const oldError: RelayError = new stream.KkwariError('CLOSED')
const errorName: 'KkwariError' = error.name
const className: 'KkwariError' = RelayError.name
declare const button: oldStream.Offer
declare const view: stream.View
const sameButton: stream.Offer = button
const sameView: oldStream.View = view
const sameOpen: typeof oldStream.openApp = stream.openApp

async function panel() {
  const room = await current('room', {
    observe(event) {
      if (event.type === 'terminal') console.log(event.code)
      if (event.type === 'compile') {
        console.log(event.source, event.readyMs, event.wire, event.decoded)
        // @ts-expect-error The public observer does not receive HTTP header details.
        event.encoding
      }
      // @ts-expect-error The release handshake is private to the Worker.
      event.release
    },
  })
  const a = readers(room.controller).shop
  // @ts-expect-error A screen has no Worker or raw connection.
  room.worker
  // @ts-expect-error Subscribing a panel does not give it the application lifetime.
  room.controller.close()
  const total: Reader<number | undefined> = a.totalKrw
  const react: ReturnType<typeof oldReact<number | undefined>> = useReact(total)
  const vue: ReturnType<typeof oldVue<number | undefined>> = useVue(total)
  // @ts-expect-error A Vue consumer cannot write back to the owner.
  vue.value = 1
  const page = await a.query.orderHistory()
  // @ts-expect-error Internal cursor history is not a rendered field.
  page.rangeId
  // @ts-expect-error A receipt cannot become an Offer.
  void room.controller.send(await room.controller.send(sameButton))
  await room.close()
  const empty: number | undefined = readers(room.controller).shop.totalKrw.getSnapshot()
  // @ts-expect-error No order query is available to a gallery consumer.
  void (await previous('wall')).controller.query.orderHistory()
  // @ts-expect-error An old consumer still cannot choose a role.
  void startRelay('shop', { actor: 'other' })
  const injected = { transport: 'ws', origin: '/other' } as const
  // @ts-expect-error Invalid options must fail even if stored in a variable.
  void startKkwari('shop', injected)
  // @ts-expect-error The option name is forbidden even if its value is undefined.
  void startRelay('room', { grants: undefined })
  // @ts-expect-error One alternative still passes an unsupported option.
  void startKkwari('shop', Math.random() < 0.5 ? injected : { transport: 'sse' })
  // @ts-expect-error An unissued command cannot be constructed in a renderer.
  const fake: oldStream.Offer = { action: 'market.adjust', access: 'write' }
}

// @ts-expect-error The application SDK does not expose low-level connection management.
void import('../../client/sdk.mjs').then((sdk) => sdk.openRealtime)
