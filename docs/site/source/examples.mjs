// Both languages run the same examples. Only the sample UI strings vary.
export function examples(lang, ui, html) {
  // The sample may be pasted into an inline script or saved as a standalone module.
  const jsString = value => JSON.stringify(value).replaceAll('<', '\\u003c')
  return {
    seatsRefused: '{"step":"stopped","requested":5,"row":{"capacity":4,"confirmed":false,"reason":"CAPACITY_EXCEEDED","requested":5,"retryable":false,"seatCount":4},"actions":["seats.review"],"error":"UNAVAILABLE"}',
    clone: `git clone https://github.com/carlos-dev-yang/kkwari.git
cd kkwari
npm run pack:framework`,
    install: `npm install --save-dev ./kkwari-0.1.0.tgz
./node_modules/.bin/kkwari init`,
    create: `./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari context meter --case add`,
    check: `./node_modules/.bin/kkwari check meter --brief`,
    build: `rustup target add wasm32-unknown-unknown
./node_modules/.bin/kkwari build`,
    counter: `<!doctype html>
<html lang="${lang}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${html(ui.title)}</title>
<button disabled>+1</button>
<output aria-label="${html(ui.total)}">—</output>
<button id="reset" hidden>${html(ui.reset)}</button>
<button id="disconnect" disabled>${html(ui.disconnect)}</button>

<script type="module">
  import { startKkwari } from './kkwari/index.mjs'

  const app = await startKkwari()
  const button = document.querySelector('button')
  const output = document.querySelector('output')
  const reset = document.querySelector('#reset')
  const disconnect = document.querySelector('#disconnect')

  const screen = app.flows.meter.attach()
  screen.watch(meter => {
    const add = meter?.actions.add
    const clear = meter?.actions.clear
    output.value = meter?.row?.meterCount ?? '—'
    disconnect.disabled = !meter
    reset.hidden = !clear
    reset.onclick = clear ? () => clear().catch(console.error) : null
    button.disabled = !add
    button.onclick = add ? () => add({ amount: 1 }).catch(console.error) : null
  })
  disconnect.onclick = () => screen.detach()
</script>
</html>`,
    serve: `python3 -m http.server 4173 --bind 127.0.0.1 --directory dist`,
    bot: `import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

const app = spawn('./node_modules/.bin/kkwari', ['run', 'meter'], {
  stdio: ['pipe', 'pipe', 'inherit']
})
app.on('exit', code => { process.exitCode = code ?? 1 })
const lines = createInterface({ input: app.stdout })[Symbol.asyncIterator]()
async function read() {
  const { value, done } = await lines.next()
  if (done) throw Error('Missing reply')
  const view = JSON.parse(value)
  if (view.error) throw Error(view.error.code)
  return view
}

const { revision, actions } = await read()
const add = actions.find(a => a.action === 'meter.add')
if (!add) throw Error('meter.add unavailable')
const command = { revision, action: add.action, input: { amount: 1 } }
app.stdin.end(JSON.stringify(command) + '\\n')

const next = await read()
console.log(next.rows[0].meterCount)
console.log(next.actions.map(a => a.action).join(' '))`,
    run: `./node_modules/.bin/kkwari run meter`,
    input: `{"revision":"REVISION","action":"meter.add","input":{"amount":3}}`,
    mcp: `{
  "command": "/path/to/app/node_modules/.bin/kkwari",
  "args": ["mcp", "meter"],
  "cwd": "/path/to/app"
}`,
    startup: `const summary = document.querySelector('#summary')
const stopSummary = app.flows.meter.watch(meter => {
  summary.value = meter?.row?.meterCount ?? '—'
})`,
    stock: `./node_modules/.bin/kkwari new stock --api`,
    routes: `{
  "version": 1,
  "routes": [{
    "module": "stock",
    "action": "stock.read",
    "path": "/warehouse/available.json",
    "query": {"itemId": "sku"},
    "reply": {"itemId": "paper.id", "available": "paper.qty"}
  }]
}`,
    rebuild: `./node_modules/.bin/kkwari check stock --brief
./node_modules/.bin/kkwari build --brief`,
    ink: `{"paper":{"id":"ink","qty":42}}`,
    lookup: `const stock = app.flows.stock
const count = document.querySelector('#stock')
stock.watch(view => {
  count.value = view?.row?.available ?? '—'
})
const read = stock.getSnapshot()?.actions.read
if (read) {
  const receipt = await read({ itemId: 'ink' })
  if (receipt.code) console.log(receipt.code)
}`,
    endpoint: `const app = await startKkwari({ endpoint: '/api/effect' })`,
    request: `{"action":"stock.read","input":{"itemId":"ink"}}`,
    response: `{"kind":"fact","api":1,"data":{"itemId":"ink","available":42}}`,
    connection: `const label = document.querySelector('#market-link')
const names = {
  online: ${jsString(ui.online)},
  reconnecting: ${jsString(ui.reconnecting)},
  delayed: ${jsString(ui.delayed)}
}
const stop = app.connection.watch(status => {
  label.textContent = status ? names[status.market] : ''
})`,
    club: `rustup target add wasm32-unknown-unknown
npm run pack:framework
node scripts/club/isolated.mjs`,
    manifest: `{
  "version": 1,
  "session": "/api/session",
  "effects": "/api/effects",
  "socket": "/api/socket",
  "events": "/api/events",
  "modules": {
    "market": {
      "scope": "review", "grants": ["customer"],
      "open": "market.read", "refresh": "market.read",
      "follow": "ws"
    },
    "social": {
      "scope": "review", "grants": ["member"],
      "open": "social.read", "refresh": "social.read",
      "follow": "sse"
    },
    "pulse": {
      "scope": "review", "grants": ["observer"],
      "open": "pulse.read", "input": { "minutes": 1 },
      "refresh": "pulse.tick", "follow": "sse"
    },
    "gallery": {
      "scope": "review",
      "grants": ["audience", "voter", "curator"],
      "open": "gallery.read", "refresh": "gallery.read",
      "follow": "ws", "via": "ws"
    }
  }
}`,
    probe: `disconnect.onclick = async () => {
  const saved = screen.getSnapshot().actions.add
  screen.detach()
  if (!saved) return
  try {
    await saved({ amount: 1 })
  } catch (error) {
    console.log(error.code)
  }
}`,
    fault: `output.value = meter?.row ? meter.row.meterCount + 1 : '—'`,
    trace: `console.log(meter?.row?.meterCount, output.value)`,
    repair: `output.value = meter?.row?.meterCount ?? '—'`,
  }
}
