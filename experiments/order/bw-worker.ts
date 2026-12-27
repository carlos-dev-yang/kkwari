import { order } from './b.ts'
import { transport } from './transport.ts'
import { serve } from './port.ts'

const owner = order(transport)
owner.subscribe(() => self.postMessage({ update: owner.getSnapshot() }))
serve(owner.send)
