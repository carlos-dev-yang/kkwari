import { useEffect, useLayoutEffect, useReducer, useRef } from 'react'
import { Shell, mount } from './screen.jsx'
import { empty, reduce, refresh, view } from './rules.ts'
import { commands } from './commands.ts'
import { remote } from './port.ts'

function useOrder() {
  const [state, dispatch] = useReducer(reduce, empty)
  const link = useRef(null)
  const active = useRef(null)
  useLayoutEffect(() => { active.current = state }, [state])
  useEffect(() => {
    const worker = remote(hint => dispatch({ hint }))
    link.current = { ...worker, send: commands(worker.request, dispatch) }
    worker.request('start').then(packet => dispatch({ packet }))
    return worker.close
  }, [])

  // Synchronize with SSE. Reviewing and going back neither start nor
  // cancel a read. Submission is initiated by the click handler below.
  const needsRead = refresh(state)
  useEffect(() => {
    if (state.packet && needsRead) link.current.request('read').then(packet => dispatch({ packet }))
  }, [needsRead, state.packet])

  async function send(command) {
    if (active.current !== state) throw Error('STALE_VIEW')
    active.current = null
    return link.current.send(state, { version: state.version, command })
  }
  return { ...view(state), send }
}

function Owner() {
  const order = useOrder()
  return <Shell current={order} />
}
mount(<Owner />)
