// A second, deliberately small HTML adapter without the lab inspector.
import { connect } from '../runtime/client.mjs'
import { bind } from '../adapters/web.mjs'
import { transport } from './transport.mjs'
import manifest from '../binding.mjs'

const options = { scope: 'propose', profile: manifest.profiles[0].profile }
const port = await transport({ ...options, mode: 'wasm', observe: () => {}, settings: () => ({}) })
const session = await connect(port, options)
const output = document.querySelector('output')
const actions = document.querySelector('nav')
const workshopId = actions.dataset.workshop
session.watch((view) => {
  output.textContent = view.phase
  actions.replaceChildren()
  for (const button of document.querySelector('template').content.querySelectorAll('button')) {
    const input = { workshopId, ...JSON.parse(button.dataset.input || '{}') }
    const intent = bind(session, button.name, input, view)
    if (!intent.enabled) continue
    const control = button.cloneNode(true)
    control.onclick = () => intent.run()
    actions.append(control)
  }
})
await session.dispatch('workshop.read', { workshopId })
window.addEventListener('pagehide', () => session.close())
