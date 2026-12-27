import { external } from './screen.jsx'
import { remote } from './port.ts'
import { order } from './b.ts'
import { reader } from './reader.ts'

function workerOwner() {
  const mirror = reader()
  const { request } = remote(mirror.publish)
  return { ...mirror, send: request }
}

const owner = IN_WORKER ? workerOwner() : order(notify => remote(notify).request)
external(owner, frame => ({
  ...frame,
  send: command => owner.send({ command, version: frame.version }),
}))
