// Session-bound view delivery. The same ordered downlink carries snapshots
// and settlements, even for SSE. The POST response is only a transport ack.
import { streamProtocol as protocol, heartbeatMs, messageLimit } from './stream.mjs'
import { offerFor } from './controller.mjs'
import { KkwariError } from './host.mjs'
export function serveStream({ id, owner, frames, drop, authorized, decode, beforeResult }) {
  const encoder = new TextEncoder()
  const { controller, observe } = owner
  if (typeof observe !== 'function') throw new KkwariError('INCOMPATIBLE')
  let seq = 0,
    issuing,
    receipt,
    call = 0,
    active = false,
    off,
    heart,
    stopped = false
  function write(kind, body = {}) {
    if (stopped) return
    if (!frames.ready()) return drop('DISCONNECTED')
    const n = ++seq
    const packet = JSON.stringify({ protocol, id, seq: n, kind, ...body })
    if (encoder.encode(packet).byteLength > messageLimit) return drop('TOO_LARGE')
    try {
      frames.write(packet, id + '/' + n)
    } catch {
      drop('DISCONNECTED')
    }
  }
  function publish(view, completed) {
    if (!authorized()) return drop('FORBIDDEN')
    if (!view.revision) return drop(view.code ?? 'DISCONNECTED')
    if (issuing && completed) {
      if (receipt || view.busy) return drop('INVALID_RESPONSE')
      receipt = { at: seq + 1, view }
      write('view', { view, settles: issuing })
    } else write('view', { view })
  }
  function live() {
    if (stopped || !authorized()) throw new KkwariError('FORBIDDEN')
  }
  async function command(bytes, stillBound = () => true) {
    if (active || stopped) return drop('INVALID_SEQUENCE')
    active = true
    let number
    try {
      // Do not consume an invalid call number, infer it from another message
      // or expose details about an action absent from this projection.
      const msg = await decode('json', bytes)
      live()
      if (
        msg?.protocol !== protocol ||
        msg.call !== call + 1 ||
        !Number.isInteger(msg.call) ||
        msg.call > 4294967295
      )
        return drop('INVALID_SEQUENCE')
      number = ++call
      const offer = offerFor(controller, msg)
      const { input } = await decode('stream.send', bytes)
      live()
      if (!stillBound()) return drop('FORBIDDEN')
      issuing = number
      const view = await controller.send(offer, input)
      issuing = undefined
      if (receipt?.view !== view) return drop('INVALID_RESPONSE')
      if (beforeResult) await beforeResult()
      live()
      if (!stillBound()) return drop('FORBIDDEN')
      // Only a pointer can cross the acknowledgment path. There is no
      // second copy that could contradict the already observed state.
      write('result', { call: number, at: receipt.at })
    } catch (e) {
      const code = e.diagnostic?.code ?? (e instanceof KkwariError ? e.code : 'INTERNAL_ERROR')
      if (stopped) return
      if (!authorized() || code === 'FORBIDDEN' || !stillBound()) return drop('FORBIDDEN')
      if (receipt) return drop('INVALID_RESPONSE')
      if (
        !number ||
        ['INTERNAL_ERROR', 'INVALID_RESPONSE', 'CLOSED', 'DISCONNECTED', 'EXPIRED'].includes(code)
      )
        return drop(code)
      write('rejected', { call: number, code, ...(e.diagnostic?.path ? { path: e.diagnostic.path } : {}) })
    } finally {
      issuing = receipt = undefined
      active = false
    }
  }
  return {
    command,
    start() {
      frames.start()
      frames.onIntent?.((bytes) => {
        command(bytes).catch(() => drop('INTERNAL_ERROR'))
      })
      off = observe(publish)
      if (stopped) return off()
      heart = setInterval(() => (authorized() ? write('ping') : drop('FORBIDDEN')), heartbeatMs)
      heart.unref?.()
    },
    end(code) {
      clearInterval(heart)
      off?.()
      if (!stopped && frames.ready()) write('end', { code })
      stopped = true
      frames.end()
    },
  }
}
