// Test expectations describe the package contract, not the site's output.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { attr, contents, document, examples, flatten, read, root, tags } from './document.mjs'

const local = './node_modules/.bin/kkwari '
const install = 'npm install --save-dev ./kkwari-0.1.0.tgz'
const pages = ['index.html', 'guide.html', 'reference.html', 'print-club.html', 'architecture.html']
const routes = pages.flatMap(file => [file, 'ko/' + file])
const assets = ['assets/site.css', 'assets/site.js', 'assets/physalis.webp']
const allowed = new Set([...routes, ...assets])
function verifyLinks(file, nodes) {
  const ids = nodes.map(node => attr(node, 'id')).filter(Boolean)
  assert.equal(new Set(ids).size, ids.length, 'Duplicate id')
  for (const node of nodes) {
    for (const { name, value } of node.attrs ?? []) {
      assert.doesNotMatch(name, /^on|^style$|^srcset$/i)
      if (!['href', 'src'].includes(name)) continue
      if (node.tagName === 'link' && attr(node, 'rel') === 'icon' && value.startsWith('data:image/svg+xml,')) continue
      assert(value && !/^(?:\w+:|\/)/.test(value), value)
      const target = new URL(value, new URL(file, root))
      const path = target.href.slice(root.href.length).split('#')[0]
      assert(target.href.startsWith(root.href) && allowed.has(path), value)
      if (target.hash) {
        const dest = path === file ? nodes : document(read(path))
        assert(dest.some(item => attr(item, 'id') === target.hash.slice(1)), file + ' → ' + value)
      }
    }
  }
}

function guide(nodes) {
  const blocks = examples(nodes)
  assert.equal(blocks.clone, 'git clone https://github.com/carlos-dev-yang/kkwari.git\ncd kkwari\nnpm run pack:framework')
  assert.equal(blocks.install, install + '\n' + local + 'init')
  assert.equal(blocks.create, local + 'new meter\n' + local + 'context meter --case add')
  assert.equal(blocks.check, local + 'check meter --brief')
  assert.equal(blocks.build, 'rustup target add wasm32-unknown-unknown\n' + local + 'build')
  const check = contents(nodes.find(n => attr(n, 'id') === 'check').parentNode)
  assert.match(check, /1을 두 번.*2.*0.*9|1 twice.*2.*0.*9/)
  for (const [id, runs, views] of [['check', 2, 1], ['show', 4, 2]]) {
    const section = contents(nodes.find(n => attr(n, 'id') === id).parentNode)
    for (const field of ['"cases":2', '"runs":' + runs, '"viewChecks":' + views]) assert(section.includes(field), field)
  }
  assert.equal(blocks.serve, 'python3 -m http.server 4173 --bind 127.0.0.1 --directory dist')
  for (const part of [
    "from './kkwari/index.mjs'", 'const app = await startKkwari()', 'const screen = app.flows.meter.attach()',
    'screen.watch(meter =>', 'disconnect.onclick = () => screen.detach()',
    'const add = meter?.actions.add', "meter?.row?.meterCount ?? '—'", 'button.disabled = !add',
    'add({ amount: 1 }).catch(console.error)', 'const clear = meter?.actions.clear',
    'reset.hidden = !clear', 'clear().catch(console.error)',
  ]) assert(blocks.counter.includes(part), part)
  assert.doesNotMatch(blocks.counter, /fetch\(|\bWorker\b|10000|\.close\(|pagehide/)
  assert.doesNotMatch(blocks.counter, /controller|\.rows\b|\.find\(|\.send\(/)
  assert.equal(blocks.counter.match(/startKkwari\(/g)?.length, 1)
  for (const term of ['engine/features/', 'Cargo', 'dist/index.html', 'views.json', 'INVALID_INPUT', 'NOT_ALLOWED',
    'engine/host.json', 'npm run pack:framework', 'dist/framework/kkwari-0.1.0.tgz', 'npm init -y',
    'screen.detach()', 'app.close()', 'STALE_VIEW']) assert(contents(nodes[0]).includes(term), term)
  for (const section of ['tools', 'controller'])
    assert(tags(nodes, 'a').some(a => attr(a, 'href') === 'reference.html#' + section), section)
}

// Exercise only the guide's UI callback with hand-written views. No package or engine runs here.
for (const file of ['guide.html', 'ko/guide.html']) test('counter display and actions · ' + file, async () => {
  const nodes = document(examples(document(read(file))).counter)
  assert.equal(attr(tags(nodes, 'button')[0], 'disabled'), '')
  assert.equal(contents(tags(nodes, 'output')[0]), '—')
  const script = contents(tags(nodes, 'script')[0])
  const start = script.indexOf('const screen =')
  assert(start > 0)
  const button = {}, output = {}, reset = {}, disconnect = {}, calls = [], errors = []
  const [, resetButton, disconnectButton] = tags(nodes, 'button')
  assert.equal(attr(resetButton, 'id'), 'reset')
  assert.equal(attr(resetButton, 'hidden'), '')
  assert.equal(contents(resetButton), file.startsWith('ko/') ? '초기화' : 'Reset')
  assert.equal(attr(disconnectButton, 'id'), 'disconnect')
  let render, detached = 0
  const screen = {
    watch(fn) { render = fn },
    detach() { detached++; render(undefined) },
  }
  runInNewContext(script.slice(start), {
    app: { flows: { meter: { attach: () => screen } } },
    button, output, reset, disconnect, console: { error: err => errors.push(err) },
  }, { timeout: 500 })
  const add = async input => calls.push({ ...input })
  render({ actions: { add } })
  assert.equal(reset.hidden, true)
  assert.equal(reset.onclick, null)
  assert.equal(output.value, '—')
  assert.equal(button.disabled, false)
  await button.onclick()
  assert.deepEqual(calls, [{ amount: 1 }])
  assert.equal(output.value, '—', 'wait for the next view')
  // A numeric total never grants permission to reset. Even 0 can carry a valid reset.
  render({ row: { meterCount: 1 }, actions: { add } })
  assert.equal(reset.hidden, true)
  const clear = async (...args) => calls.push(['clear', ...args])
  render({ row: { meterCount: 1 }, actions: { add, clear } })
  assert.equal(reset.hidden, false)
  await reset.onclick()
  assert.deepEqual(calls[1], ['clear'])
  assert.equal(output.value, 1)
  render({ row: { meterCount: 0 }, actions: { clear } })
  assert.equal(reset.hidden, false)
  render({ row: { meterCount: 0 }, actions: {} })
  assert.equal(reset.hidden, true)
  assert.equal(reset.onclick, null)
  assert.equal(output.value, 0)
  assert.equal(button.disabled, true)
  assert.equal(button.onclick, null)
  const refusal = new Error('STALE_VIEW')
  render({ row: { meterCount: 9999 }, actions: { add: async () => { throw refusal }, clear } })
  await button.onclick()
  assert.deepEqual(errors, [refusal])
  assert.equal(output.value, 9999)
  render({ row: { meterCount: 10000 }, actions: { clear } })
  assert.equal(button.disabled, true)
  assert.equal(button.onclick, null)
  assert.equal(reset.hidden, false)
  assert.equal(output.value, 10000)
  assert.equal(disconnect.disabled, false)
  render({ row: { meterCount: 1 }, actions: { add, clear } })
  disconnect.onclick()
  assert.equal(reset.onclick, null)
  assert.equal(reset.hidden, true)
  assert.equal(detached, 1)
  assert.equal(disconnect.disabled, true)
  assert.equal(output.value, '—')
  assert.equal(button.disabled, true)
  assert.equal(button.onclick, null)
})

function secondView(nodes) {
  const code = examples(nodes).startup
  assert(code.includes('app.flows.meter.watch('))
  assert.doesNotMatch(code, /startKkwari\(|\.close\(|controller\.send/)
  assert(contents(nodes[0]).includes('<output id="summary"'))
  let render
  const output = {}
  const stop = () => {}
  const detach = runInNewContext(code + '\nstopSummary', {
    document: { querySelector(selector) { assert.equal(selector, '#summary'); return output } },
    app: { flows: { meter: { watch(fn) { render = fn; return stop } } } },
  }, { timeout: 500 })
  assert.equal(detach, stop)
  render({ row: { meterCount: 2 } })
  assert.equal(output.value, 2)
  render(undefined)
  assert.equal(output.value, '—')
}

function tools(nodes) {
  const heading = nodes.find(node => attr(node, 'id') === 'tools')
  assert(heading, 'Local tools')
  const section = flatten(heading.parentNode)
  assert.deepEqual(tags(section, 'dt').map(contents), [local + 'run meter', local + 'mcp meter'])
  const descriptions = tags(section, 'dd').map(contents)
  assert.match(descriptions[0], /JSON Lines/)
  assert.match(descriptions[1], /stdio/)
  const text = contents(tags(nodes, 'article')[0])
  assert.doesNotMatch(text, /planned|예정/i)
  for (const term of ['HEADLESS_EXTERNAL', 'HEADLESS_HOSTED', 'meter.clear', 'STALE_VIEW',
    'view_get', 'view_send', 'result.structuredContent']) assert(text.includes(term), term)
  const terminal = contents(nodes.find(n => attr(n, 'id') === 'terminal').parentNode)
  assert.match(terminal, /9996.*9,999.*INVALID_INPUT.*10,000.*meter\.clear.*NOT_ALLOWED/s)
  const { input, mcp, bot } = examples(nodes)
  assert.match(bot, /const \{ revision, actions \} = await read\(\)/)
  assert.match(bot, /actions\.find\(a => a\.action === 'meter.add'\)/)
  assert(input && mcp, 'A complete input and client example')
  assert.deepEqual(JSON.parse(input), { revision: 'REVISION', action: 'meter.add', input: { amount: 3 } })
  assert.deepEqual(JSON.parse(mcp), {
    command: '/path/to/app/node_modules/.bin/kkwari', args: ['mcp', 'meter'], cwd: '/path/to/app',
  })
}

function reads(nodes) {
  const section = nodes.find(n => attr(n, 'id') === 'reads').parentNode
  const text = contents(section)
  for (const term of ['engine/reads.json', 'GET /warehouse/available.json?sku=ink', 'dist/warehouse/available.json',
    'requiresEndpoint', 'startKkwari()', 'POST', 'INVALID_RESPONSE']) assert(text.includes(term), term)
  assert.doesNotMatch(text, /only when the app includes a public|--api.*업무가 있을 때만/)
  const code = examples(flatten(section))
  assert.deepEqual(JSON.parse(code.routes), {
    version: 1, routes: [{ module: 'stock', action: 'stock.read', path: '/warehouse/available.json',
      query: { itemId: 'sku' }, reply: { itemId: 'paper.id', available: 'paper.qty' } }],
  })
  assert.deepEqual(JSON.parse(code.ink), { paper: { id: 'ink', qty: 42 } })
  assert.equal(code.rebuild, local + 'check stock --brief\n' + local + 'build --brief')
  for (const term of ['app.flows.stock', "read({ itemId: 'ink' })", "?.row?.available ?? '—'", 'console.log(receipt.code)'])
    assert(code.lookup.includes(term), term)
  assert.doesNotMatch(code.lookup, /fetch\(|endpoint:|new Worker|startKkwari\(/)
}

function detach(nodes) {
  const text = contents(nodes.find(n => attr(n, 'id') === 'detach').parentNode)
  assert.match(text, /other views|다른 화면/i)
  for (const term of ['STALE_VIEW', 'screen.detach()', 'app.flows.meter.attach()']) assert(text.includes(term), term)
  const { probe } = examples(nodes)
  assert(probe.includes('const saved = screen.getSnapshot().actions.add'))
  assert(probe.includes('screen.detach()'))
  assert(probe.indexOf('screen.detach()') < probe.indexOf('await saved({ amount: 1 })'))
  assert(probe.includes('console.log(error.code)'))
  assert.doesNotMatch(probe, /app.close\(|STALE_VIEW/)
}

function rows(nodes) {
  return tags(nodes, 'tbody').flatMap(tbody => tags(flatten(tbody), 'tr'))
    .map(tr => tr.childNodes.filter(n => n.tagName).map(contents))
}

function labels(nodes) {
  const home = nodes.some(node => attr(node, 'id') === 'intro')
  for (const table of tags(nodes, 'table')) {
    const columns = tags(flatten(table), 'th').filter(n => attr(n, 'scope') === 'col').map(contents)
    const cells = flatten(table).filter(n => n.tagName === 'td' || attr(n, 'scope') === 'row')
    assert.equal(columns.length, home ? 3 : 4)
    cells.forEach((cell, i) => assert.equal(attr(cell, 'data-column'), columns[i % columns.length]))
  }
}

function club(nodes) {
  const blocks = examples(nodes)
  assert.deepEqual(blocks.club.split('\n'), [
    'rustup target add wasm32-unknown-unknown', 'npm run pack:framework', 'node scripts/club/isolated.mjs',
  ])
  const { version, session, effects, socket, events, modules } = JSON.parse(blocks.manifest)
  assert.deepEqual([version, session, effects, socket, events],
    [1, '/api/session', '/api/effects', '/api/socket', '/api/events'])
  const paths = Object.entries(modules).map(([id, m]) => [id, m.follow, m.via ?? 'http', m.refresh])
  assert.deepEqual(paths, [
    ['market', 'ws', 'http', 'market.read'], ['social', 'sse', 'http', 'social.read'],
    ['pulse', 'sse', 'http', 'pulse.tick'], ['gallery', 'ws', 'ws', 'gallery.read'],
  ])
  assert.deepEqual(modules.pulse.input, { minutes: 1 })
  assert.deepEqual(rows(nodes), [['1', '28,000', '3,000', '31,000'], ['2', '56,000', '0', '56,000']])
  assert(tags(nodes, 'a').some(a => attr(a, 'href') === 'reference.html#connection'))
  for (const word of ['app.actor', 'WebSocket', 'SSE', 'market.status', 'NOT_FOUND', 'STALE_RESOURCE',
    'examples/club', 'location', 'npm start', 'club.json'])
    assert(contents(nodes[0]).includes(word), word)
}

function connection(nodes) {
  const text = contents(nodes[0])
  for (const key of ['requiresEndpoint', local + 'build --brief', '/api/effect', 'app.connection', 'ready'])
    assert(text.includes(key), key)
  const ko = attr(tags(nodes, 'html')[0], 'lang') === 'ko'
  const heading = nodes.find(node => attr(node, 'id') === 'connection')
  assert(heading, 'Connection section')
  const siblings = heading.parentNode.childNodes
  const list = siblings.slice(siblings.indexOf(heading) + 1).find(node => node.tagName === 'ul')
  assert(list, 'Connection states')
  const states = tags(flatten(list), 'li').map(li => contents(tags(flatten(li), 'code')[0]))
  assert.deepEqual(states, ['online', 'reconnecting', 'delayed'])
  const label = { textContent: 'previous' }
  let display
  runInNewContext(examples(nodes).connection, {
    app: { connection: { watch(fn) { display = fn } } },
    document: { querySelector(id) { assert.equal(id, '#market-link'); return label } },
  }, { timeout: 500 })
  // A working socket may still be showing the last total. Test a new view
  // attached during a failed refresh as well as recovery and access loss.
  const online = ko ? '연결됨' : 'Connected'
  const reconnecting = ko ? '연결을 복구하고 있습니다. 마지막으로 받은 금액입니다.' : 'Reconnecting. The total shown is from the last update.'
  const delayed = ko ? '금액을 다시 확인하고 있습니다. 마지막으로 받은 금액입니다.' : 'Checking the total. The amount shown is from the last update.'
  for (const [state, expected] of [
    [{ market: 'delayed', social: 'online' }, delayed],
    [{ market: 'online', social: 'delayed' }, online],
    [{ market: 'reconnecting', social: 'online' }, reconnecting],
    [{ market: 'delayed', social: 'reconnecting' }, delayed],
    [{ market: 'online', social: 'reconnecting' }, online],
    [{ market: 'delayed', social: 'online' }, delayed],
    [undefined, ''],
  ]) {
    display(state)
    assert.equal(label.textContent, expected)
  }
}

function motivation(nodes) {
  const ko = attr(tags(nodes, 'html')[0], 'lang') === 'ko'
  const heading = contents(tags(nodes, 'h1')[0])
  assert.match(heading, ko ? /같은 업무.*사람.*화면.*AI.*도구/ : /one workflow.*UI for people.*tools for AI/i)
  const pitch = contents(nodes.find(n => attr(n, 'class') === 'pitch'))
  for (const term of ['Rust', 'CLI', 'MCP', ko ? '봇' : 'bot', ko ? 'AI' : 'AI agent'])
    assert.ok(pitch.includes(term), term)
  assert.match(pitch, ko ? /현재 값.*동작.*입력 형식/ : /current values.*actions.*input schemas/)
  assert.doesNotMatch(contents(tags(nodes, 'main')[0]), /주문|checkout|\border\b/i)
  const main = flatten(tags(nodes, 'main')[0])
  for (const url of ['guide.html', 'reference.html#bot', 'reference.html#tools', 'architecture.html#booking',
    'guide.html#compare', 'reference.html#mcp', 'architecture.html#detach'])
    assert(tags(main, 'a').some(a => attr(a, 'href') === url), url)
  assert.match(pitch, ko ? /CLI.*MCP.*외부 통신이 없는 공개/ : /CLI.*MCP.*public.*no network/i)
  assert.match(pitch, ko ? /같은 규칙.*별도 세션/ : /same Rust rules.*own session/)
  assert.match(pitch, ko ? /로그인한 탭/ : /signed-in browser/i)
  assert.doesNotMatch(pitch, /주문|checkout|order|31,000|%|Chromium/i)
  const seats = nodes.find(n => attr(n, 'aria-labelledby') === 'automation')
  assert.match(contents(seats), /view_get.*view_send/)
  assert.match(contents(seats), ko ? /네 자리.*다섯 자리.*확정하지 않습니다/ : /four seats.*five.*neither client confirms/i)
  assert.deepEqual(rows(flatten(seats)).map(row => row.slice(1)), [
    ['Review', 'seats.review'], ['Review, Confirm', 'seats.review, seats.confirm'],
    ko ? ['둘 다 비활성', 'actions가 비어 있음'] : ['Both disabled', 'Empty actions'],
  ])
  assert.deepEqual(tags(main, 'h2').map(h => attr(h, 'id')), ['automation', 'outcomes'])
}

function architecture(nodes) {
  const ko = attr(tags(nodes, 'html')[0], 'lang') === 'ko'
  const text = contents(tags(nodes, 'article')[0])
  const section = nodes.find(n => attr(n, 'id') === 'booking').parentNode
  const booking = contents(section)
  for (const word of ['examples/booking/README' + (ko ? '.ko' : '') + '.md', 'node agent.mjs --confirm 2',
    'node agent.mjs --confirm 4 5', 'node agent.mjs --confirm 7', 'node agent.mjs --confirm --allow-capacity 7',
    'seats.review', 'revision', 'seats.confirm', 'OUT_OF_RANGE', 'STALE_VIEW', 'NOT_ALLOWED',
    ko ? '종료 코드 1' : 'exit code 1', 'cases/capacity.json', '$.expect.actions[1]', 'CAPACITY'])
    assert(booking.includes(word), word)
  assert.doesNotMatch(booking, /INVALID_INPUT/)
  const guide = ko ? 'README.ko.md' : 'README.md'
  const path = 'examples/print/' + guide
  const command = 'npm run demo -- quote --keep'
  const quote = tags(flatten(section), 'p').find(p => contents(p).includes(path))
  assert(quote, path)
  assert.deepEqual(tags(flatten(quote), 'code').map(contents), [path, command])
  assert.match(contents(quote), ko ? /저장소 루트/ : /repository root/)
  assert.match(contents(quote), ko ? /모델 호출 없이/ : /without a model/)
  assert(read('../../' + path).includes('\n' + command + '\n'))
  assert(read('../../examples/booking/' + guide).includes('](../print/' + guide + ')'))
  const { steps, expect } = JSON.parse(read('../../examples/booking/seats/cases/capacity.json'))
  const { phases, effects, code, actions, ...row } = expect
  assert.deepEqual(JSON.parse(examples(flatten(section)).seatsRefused), {
    step: 'stopped', requested: steps[1].input.quantity, row, actions, error: code,
  })
  const origin = contents(nodes.find(n => attr(n, 'id') === 'origin').parentNode)
  for (const term of ['AI', 'CLI', 'MCP', 'view_get', 'view_send', 'meter.clear', 'STALE_VIEW', 'revision'])
    assert(origin.includes(term), term)
  assert.match(origin, ko ? /자동화|봇/ : /automation|bot/i)
  assert.doesNotMatch(origin, /order.*two screens|두 화면.*다르게/)
  assert.deepEqual(tags(nodes, 'h2').map(node => attr(node, 'id')),
    ['booking', 'origin', 'decisions', 'detach', 'reproduce', 'license'])
  for (const word of ['React', 'CLI', 'HTML', 'market.status', 'app.flows', 'views.json'])
    assert(text.includes(word), word)
  detach(nodes)
  const { fault, trace, repair } = examples(nodes)
  assert(examples(document(read(ko ? 'ko/guide.html' : 'guide.html'))).counter.includes(repair))
  for (const [source, expected] of [[fault, 2], [repair, 1]]) {
    const log = []
    runInNewContext(source + '\n' + trace, {
      meter: { row: { meterCount: 1 } }, output: {}, console: { log(...args) { log.push(args) } },
    }, { timeout: 500 })
    assert.deepEqual(log, [[1, expected]])
  }
  const comparison = rows(flatten(nodes.find(n => attr(n, 'id') === 'reproduce').parentNode))
  assert.deepEqual(comparison.map(row => row.slice(1, 3)), [['1', '1'], ['1', '2']])
  assert(text.includes(local + 'build'))
  assert(tags(nodes, 'a').some(a => attr(a, 'href') === 'guide.html#show'))
  const license = contents(nodes.find(n => attr(n, 'id') === 'license').parentNode)
  for (const word of ko ? ['MIT', '코드', '문서', '예제', '제3자', '이미지', 'npm']
    : ['MIT', 'code', 'documentation', 'examples', 'Third-party', 'images', 'npm']) assert(license.includes(word), word)
}

function outcomes(nodes) {
  const counter = nodes.find(n => attr(n, 'aria-labelledby') === 'outcomes')
  assert(contents(counter).includes('npm run pack:framework'))
  const items = rows(flatten(counter))
  assert.deepEqual(items.map(row => row.slice(1)), [
    ['—', 'meter.add'], ['1', 'meter.add, meter.clear'], ['10,000', 'meter.clear'],
  ])
}

for (const file of routes) test('independent page · ' + file, () => {
  const source = read(file)
  const nodes = document(source)
  const ko = file.startsWith('ko/')
  const route = file.split('/').at(-1)
  const text = contents(nodes[0])
  const lang = ko ? 'ko' : 'en'
  assert.equal(attr(tags(nodes, 'html')[0], 'lang'), lang)
  for (const name of ['main', 'h1', 'title', 'footer']) assert.equal(tags(nodes, name).length, 1, name)
  const footer = contents(tags(nodes, 'footer')[0])
  assert(footer.includes('kkwari 0.1.0'))
  assert.match(footer, ko ? /공개 소스/ : /Public source/)
  assert.match(footer, ko ? /npm에 배포하지 않았습니다/ : /Not published on npm/)
  assert.doesNotMatch(text, /비공개 검토용|외부 공개는 승인 전|private review build|public release is pending/i)
  assert.match(footer, /MIT/)
  assert.doesNotMatch(text, /licensing (?:is|are) pending|라이선스는 승인 전|UNLICENSED/)
  assert(tags(nodes, 'a').some(a => attr(a, 'href') === 'architecture.html'))
  assert(tags(nodes, 'a').some(a => attr(a, 'href') === 'architecture.html#license'))
  assert.doesNotMatch(text, /\bnpx\s+kkwari|npm (?:i|install) (?:--save-dev )?kkwari\b/)
  assert.equal(tags(nodes, 'script').length, 1)
  assert(!tags(nodes, 'a').some(n => attr(n, 'download') !== undefined))
  assert.equal(tags(nodes, 'a').filter(a => attr(a, 'aria-current') === 'page').length, 1)
  const alternate = tags(nodes, 'a').find(a => attr(a, 'hreflang') === (ko ? 'en' : 'ko'))
  assert.equal(attr(alternate, 'href'), (ko ? '../' : 'ko/') + route)
  verifyLinks(file, nodes)
  labels(nodes)
  if (route === 'index.html') {
    assert(text.includes('meter.add'))
    motivation(nodes)
    assert.equal(examples(nodes).install, install)
    outcomes(nodes)
  }
  if (route === 'guide.html') guide(nodes)
  if (route === 'reference.html') {
    connection(nodes)
    tools(nodes)
    reads(nodes)
    const code = examples(nodes)
    secondView(nodes)
    for (const term of ['meter?.row?.meterCount', 'meter?.actions.add', 'app.controller', 'controller.getSnapshot()',
      'controller.watch(render)', 'controller.send(offer, input)']) assert(text.includes(term), term)
    assert.equal(code.stock, local + 'new stock --api')
    assert.equal(code.endpoint, "const app = await startKkwari({ endpoint: '/api/effect' })")
    assert.equal(JSON.parse(code.response).data.available, 42)
    for (const key of ['INVALID_RESPONSE', 'INVALID_INPUT', 'INVALID_TYPE', 'MISSING_FIELD', 'OUT_OF_RANGE', '$.input.amount',
      'startKkwari', 'watch', 'send', 'app.close()', 'app.actor', 'receipt.code', 'error.code',
      'engine/host.json', 'WebSocket', 'SSE']) assert(text.includes(key), key)
  }
  if (route === 'print-club.html') club(nodes)
  if (route === 'architecture.html') architecture(nodes)
})

test('both languages use the same commands, features and fragment identifiers', () => {
  for (const page of pages) {
    const groups = [page, 'ko/' + page].map(p => document(read(p)))
    const ids = groups.map(nodes => nodes.map(n => attr(n, 'id')).filter(Boolean))
    assert.deepEqual(ids[0], ids[1])
    const blocks = groups.map(nodes => Object.fromEntries(Object.entries(examples(nodes)).map(
      ([key, text]) => [key, text.replace(/lang="ko"/g, 'lang="en"').replaceAll('합계', 'Total').replaceAll('화면 연결 끊기', 'Disconnect view')
        .replaceAll('>초기화</button>', '>Reset</button>')
        .replaceAll('꽈리 카운터', 'kkwari counter').replaceAll('연결됨', 'Connected')
        .replaceAll('연결을 복구하고 있습니다. 마지막으로 받은 금액입니다.', 'Reconnecting. The total shown is from the last update.')
        .replaceAll('금액을 다시 확인하고 있습니다. 마지막으로 받은 금액입니다.', 'Checking the total. The amount shown is from the last update.')])))
    assert.deepEqual(blocks[0], blocks[1], page)
  }
})

test('both site guides point to local pages and agree on package and license scope', () => {
  for (const file of ['README.md', 'README.ko.md']) {
    const text = read(file)
    for (const term of ['npm run pack:framework', 'dist/framework/kkwari-0.1.0.tgz', 'MIT',
      'app.flows.meter.attach()', 'architecture.html#reproduce', 'reference.html#controller',
      'architecture.html#detach', 'reference.html#reads', 'run meter', 'mcp meter', 'engine/reads.json'])
      assert(text.includes(term), file + ' · ' + term)
    assert.match(text, file === 'README.ko.md' ? /공개 저장소/ : /public repository/)
    assert.match(text, file === 'README.ko.md' ? /npm에 배포하지 않았습니다/ : /not published on npm/i)
    assert.doesNotMatch(text, /licensing (?:is|are) pending|라이선스는 승인 전/)
    for (const [, href] of text.matchAll(/\]\(([^)]+)\)/g)) {
      const [target, id] = href.split('#')
      assert(new URL(target, root).href.startsWith(root.href), href)
      const source = read(target)
      if (id) assert(document(source).some(node => attr(node, 'id') === id), href)
    }
  }
})

test('site assets are local, present and portable', () => {
  for (const file of assets) assert(readFileSync(new URL(file, root)).length > 100, file)
  const record = JSON.parse(read('media.json'))['docs/site/assets/physalis.webp']
  const image = readFileSync(new URL('assets/physalis.webp', root))
  assert.equal(record.sha256, createHash('sha256').update(image).digest('hex'))
  assert.equal(record.kind, 'generated-image')
  assert.match(record.sourcePngSha256, /^[0-9a-f]{64}$/)
  assert.doesNotMatch(read('assets/site.css'), /@import|url\s*\(|https?:/i)
  assert.doesNotMatch(read('assets/site.js'), /fetch\(|\.innerHTML|eval\(|https?:/)
})

for (const [reason, file, before, after, check] of [
  ['wrong clone path', 'ko/guide.html', 'carlos-dev-yang/kkwari.git', 'unknown/repo.git', guide],
  ['missing local setup', 'print-club.html', 'node scripts/club/isolated.mjs', 'npm start', club],
  ['registry install', 'guide.html', './kkwari-0.1.0.tgz', 'kkwari', guide],
  ['repository launcher', 'guide.html', local + 'init', './kkwari init', guide],
  ['serving private sources', 'guide.html', ' --directory dist', '', guide],
  ['using a stale value', 'guide.html', "?? '—'", '?? output.value', guide],
  ['shared actions after screen removal', 'guide.html', 'app.flows.meter.attach()', 'app.flows.meter', guide],
  ['closing the entire app to remove a view', 'ko/guide.html', 'screen.detach()', 'app.close()', guide],
  ['incorrect stock query', 'reference.html', '"sku"', '"itemId"', reads],
  ['using the wrong stock field', 'ko/reference.html', 'paper.qty', 'paper.price', reads],
  ['hiding lookup errors', 'ko/reference.html', 'console.log(receipt.code)', 'console.log("OK")', reads],
  ['using the wrong amount to reach 9999', 'reference.html', '9996', '9997', tools],
  ['misreporting the disabled command', 'ko/reference.html', 'NOT_ALLOWED', 'INVALID_INPUT', tools],
  ['treating a missing receipt as a failure', 'print-club.html', 'NOT_FOUND', 'FAILED', club],
  ['hardcoded stock count', 'reference.html', "?.row?.available ?? '—'", ' ? 42 : 0', reads],
  ['submitting before detach', 'architecture.html', 'await saved({ amount: 1 })', 'await Promise.resolve()', detach],
  ['invented stale result', 'ko/architecture.html', 'console.log(error.code)', "console.log('STALE_VIEW')", detach],
  ['client starting a JSON Lines session', 'ko/reference.html', '["mcp", "meter"]', '["run", "meter"]', tools],
  ['using a fixed revision', 'reference.html', '"revision":"REVISION"', '"revision":"1"', tools],
  ['old counter rows', 'ko/guide.html', 'meter?.row?.meterCount', 'meter?.rows[0]?.meterCount', guide],
  ['second app for a second view', 'reference.html', 'const stopSummary =', 'startKkwari()\nconst stopSummary =', secondView],
  ['script invoked as MCP', 'reference.html', 'run meter', 'mcp meter', tools],
  ['HTTP transport for MCP', 'ko/reference.html', 'stdio', 'http', tools],
  ['omitting shared rules', 'ko/index.html', '같은 규칙', '다른 규칙', motivation],
  ['missing automation topic', 'ko/index.html', '봇은 CLI', '개발자는 CLI', motivation],
  ['confirm before review', 'index.html', 'seats.review', 'seats.confirm', motivation],
  ['approving a different quantity', 'ko/index.html', '확정하지 않습니다', '확정합니다', motivation],
  ['skipping the automation limits', 'index.html', 'no network', 'any network', motivation],
  ['pretending the CLI shares an open tab', 'ko/index.html', '별도 세션', '같은 세션', motivation],
  ['wrong MCP command name', 'index.html', 'view_send', 'meter_send', motivation],
  ['broken link to MCP instructions', 'index.html', 'reference.html#mcp', 'architecture.html', motivation],
  ['missing stale-action protection', 'architecture.html', 'STALE_VIEW', 'OK', architecture],
  ['offering confirmation after refusal', 'architecture.html', '["seats.review"]', '["seats.review","seats.confirm"]', architecture],
  ['misreporting the seat limit', 'ko/architecture.html', '"capacity":4', '"capacity":5', architecture],
  ['display error in the proposed fix', 'ko/architecture.html', "meter?.row?.meterCount ?? '—'", 'meter.row.meterCount + 1', architecture],
  ['wrong browser result', 'architecture.html', 'data-column="Observed">2', 'data-column="Observed">1', architecture],
  ['lost action after increment', 'index.html', 'meter.clear', 'meter.delete', outcomes],
  ['incorrect reflow label', 'index.html', 'data-column="Step"', 'data-column="After"', labels],
  ['incorrect shipping', 'print-club.html', '31,000</td>', '28,000</td>', club],
  ['sending votes by HTTP', 'print-club.html', '"via": "ws"', '"via": "http"', club],
  ['incorrect report refresh', 'print-club.html', '"pulse.tick"', '"pulse.read"', club],
  ['wrong connection indicator', 'reference.html', 'names[status.market]', 'names[status.social]', connection],
  ['missing delayed definition', 'reference.html', '<li><code>delayed</code>', '<li><code>online</code>', connection],
  ['a failed refresh shown as online', 'reference.html', 'names[status.market]',
    "names[status.market === 'delayed' ? 'online' : status.market]", connection],
  ['a failed refresh shown as a lost connection', 'ko/reference.html', 'names[status.market]',
    "names[status.market === 'delayed' ? 'reconnecting' : status.market]", connection],
  ['retained connection text after access loss', 'reference.html', "names[status.market] : ''",
    'names[status.market] : label.textContent', connection],
  ['missing public endpoint hint', 'reference.html', 'requiresEndpoint', 'hosted', connection],
  ['external URL', 'index.html', 'href="guide.html"', 'href="https://example.invalid/"', nodes => verifyLinks('index.html', nodes)],
  ['dead target', 'index.html', 'href="guide.html"', 'href="guide.html#missing"', nodes => verifyLinks('index.html', nodes)],
]) test('rejects ' + reason, () => {
  const page = read(file).replace(/<\/?span>/g, '')
  const modified = page.replaceAll(before, after)
  assert.notEqual(page, modified, reason)
  assert.throws(() => check(document(modified)), assert.AssertionError)
})
