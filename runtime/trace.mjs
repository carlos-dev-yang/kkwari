// Opt-in synthetic lab evidence, never a checkpoint. A trace is a closed
// test vector: replay has no network, no credentials and no wall-clock wait.
export const FORMAT = 'relay.trace/1'
export const MAX_FRAMES = 128

export function record(event, { view, effect }) {
  const { generation, ...stamp } = view.stamp
  let stimulus
  switch (event.type) {
    case 'open':
      stimulus = { type: 'open', scope: event.scope, profile: event.profile }
      break
    case 'dispatch':
      stimulus = { type: 'dispatch', action: event.action, input: event.input }
      break
    case 'settle':
      stimulus = { type: 'settle', ticket: event.ticket, response: event.response }
      break
    default:
      throw new Error('INVALID_EVENT')
  }
  return structuredClone({ event: stimulus, view: { ...view, stamp }, ...(effect ? { effect } : {}) })
}

export function recorder() {
  const trace = { format: FORMAT, frames: [] }
  return {
    trace,
    observe(event, frame) {
      if (trace.frames.length >= MAX_FRAMES) throw new Error('TRACE_LIMIT')
      trace.frames.push(record(event, frame))
    },
  }
}
