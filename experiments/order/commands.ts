import { view, write, type Command, type State, type Event } from './rules.ts'
import type { IO } from './transport.ts'

export type Intent = { version: number; command: Command }
export type Result = { order?: string }

// A and B reuse one event handler per owner. A lost write waits for its
// own receipt, even if another order arrives before the explicit lookup.
export function commands(io: IO, apply: (event: Event) => void) {
  let original: ((result: Result) => void) | undefined
  return async (s: State, { version, command }: Intent): Promise<Result> => {
    if (version !== s.version || !view(s)?.actions.includes(command)) throw Error('STALE_VIEW')
    if (command === 'review' || command === 'back') {
      apply({ reviewing: command === 'review' })
      return {}
    }
    const manual = command === 'status'
    const body = manual ? s.pending! : write(s, command)
    if (manual) apply({ checking: true })
    else apply({ begin: body })
    const status = { status: body.reference }
    try {
      const packet = await io(manual ? status : body).catch(async e => {
        if (manual || e.message !== 'TRANSPORT') throw e
        // Same one automatic status check and backoff as market.
        await new Promise(resolve => setTimeout(resolve, 150))
        return io(status)
      })
      apply({ packet })
      const result = { order: packet.confirmed?.orderNumber }
      original?.(result)
      original = undefined
      return result
    } catch (e) {
      if (!(e instanceof Error) || e.message !== 'TRANSPORT') throw e
      apply({ checking: false })
      if (manual) return {}
      return new Promise<Result>(resolve => { original = resolve })
    }
  }
}
