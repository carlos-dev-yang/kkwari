import { serve } from './port.ts'
import { transport } from './transport.ts'
serve(transport(update => self.postMessage({ update })))
