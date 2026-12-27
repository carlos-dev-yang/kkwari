// Independent negatives, deliberately altering implementation/contract files
// in a disposable copy. The expected cases remain read-only for every probe.
import assert from 'node:assert/strict'
import { disposable } from './disposable.mjs'
import { machine } from './stats.mjs'
import { source } from './client/source.mjs'

const input = source()
const copy = disposable()
const { read, write, kkwari } = copy
const probes = []
const ensure = (id) => {
  const result = kkwari('check', id)
  assert.equal(result.status, 0, JSON.stringify(result.data.error ?? result.data.reports?.at(-1)))
  return result.ms
}

function mutate(label, id, filename, change, predicate) {
  const path = 'engine/features/' + id + '/' + filename
  const before = read(path)
  const edited = change(before)
  assert.notEqual(edited, before, 'mutation target changed: ' + label)
  write(path, edited)
  let r
  try {
    r = kkwari('check', id)
  } finally {
    write(path, before)
  }
  const { data } = r
  const item = data.reports?.find((s) => !s.ok)
  const diagnostic = data.error ?? item?.diff ?? item?.error
  assert.equal(r.status, 1, label + ' escaped')
  assert.ok(diagnostic, label)
  assert.ok(predicate(diagnostic, item, data), label + ' ' + JSON.stringify(diagnostic))
  const result = {
    label,
    module: id,
    file: path,
    firstMs: r.ms,
    case: item?.file,
    diagnostic,
    comparisonsInFailingCase: item?.runs ?? 0,
    disagreeingPaths: item?.mismatches?.length ?? 0,
    effectsInFailingCase: item?.effects?.length ?? 0,
    repro: item?.repro,
  }
  probes.push(result)
  console.error(label, diagnostic.code ?? diagnostic.path, r.ms + ' ms')
}
const replace = (a, b) => (s) => s.replace(a, b)
const contract = (change) => (s) => {
  const value = JSON.parse(s)
  change(value)
  return JSON.stringify(value, null, 2)
}
const code = (expected) => (d) => d.code === expected
try {
  const coldMs = ensure('edition')
  mutate(
    'wrong unit price',
    'edition',
    'rules.rs',
    replace('80 * sheets', '81 * sheets'),
    (d, item) => d.path === '$.expect.quote.totalKrw' && item.mismatches.length === 0 && item.runs === 3,
  )
  mutate(
    'undeclared phase edge',
    'edition',
    'mod.rs',
    replace('Change::to(Phase::Quoted)', 'Change::to(Phase::Blank)'),
    (d) => d.code === 'INVALID_TRANSITION' && d.path === '$.steps[0].action',
  )
  mutate(
    'missing required projection',
    'edition',
    'mod.rs',
    replace('quote: self.current', 'quote: None'),
    (d) => d.code === 'INVALID_OUTPUT' && d.path === '$.steps[0].action',
  )
  mutate(
    'denied first command',
    'edition',
    'mod.rs',
    replace('action != Action::EditionUndo || !self.previous.is_empty()', 'action != Action::EditionQuote'),
    (d, item) =>
      d.code === 'NOT_ALLOWED' &&
      d.path === '$.steps[0].action' &&
      !d.actions.includes('edition.quote') &&
      item.effects.length === 0,
  )
  mutate(
    'wall clock in feature',
    'edition',
    'mod.rs',
    (s) => s + '\nfn time(){let _=std::time::SystemTime::now();}\n',
    code('AMBIENT_INPUT'),
  )
  mutate(
    'host environment macro',
    'edition',
    'mod.rs',
    (s) => s + '\nfn env_value()->&\'static str{env!("CARGO_PKG_VERSION")}\n',
    code('AMBIENT_INPUT'),
  )
  mutate(
    'unknown input type',
    'edition',
    'contract.json',
    contract((s) => (s.commands[0].input.inks = 'number')),
    code('INVALID_TYPE'),
  )
  mutate(
    'wire type changed without version',
    'edition',
    'contract.json',
    contract((s) => (s.commands[0].input.copies[1] = 9999)),
    code('VERSION_REQUIRED'),
  )
  mutate(
    'unknown state in transition',
    'edition',
    'contract.json',
    contract((s) => (s.edges.blank = ['speling'])),
    code('INVALID_EDGE'),
  )
  mutate(
    'forgotten handler arm',
    'edition',
    'contract.json',
    contract((s) => {
      s.version++
      s.commands.push({ ...s.commands[1], id: 'Apply', action: 'edition.apply' })
    }),
    code('E0004'),
  )
  mutate(
    'duplicate field spelling',
    'edition',
    'contract.json',
    (s) => s.replace(/"version"\s*:\s*(\d+)/, '"version":$1,"version":$1'),
    (d) => JSON.stringify(d).includes('DUPLICATE_KEY'),
  )
  ensure('edition')
  ensure('booking')
  mutate(
    'array instead of fixture',
    'booking',
    'contract.json',
    contract((s) => {
      s.fixture = []
    }),
    (d) => d.code === 'INVALID_TYPE' && d.path === '$.fixture',
  )
  mutate(
    'positional command',
    'booking',
    'contract.json',
    contract((s) => {
      s.commands[1] = Object.values(s.commands[1])
    }),
    (d) => d.code === 'INVALID_TYPE' && d.path === '$.commands[1]',
  )
  mutate(
    'null request',
    'booking',
    'contract.json',
    contract((s) => {
      s.commands[1].request = null
    }),
    (d) => d.code === 'INVALID_TYPE' && d.path === '$.commands[1].request',
  )
  mutate(
    'wrong competition hook',
    'booking',
    'contract.json',
    contract((s) => {
      s.fixture.compete = ['Read']
    }),
    code('INVALID_FIXTURE'),
  )
  mutate(
    'wrong read before write',
    'booking',
    'mod.rs',
    replace(
      /(self\.propose_after_read\s*=\s*true;[\s\S]*?Ok\()Request::Read\s*\{\s*workshop_id\s*\}/,
      '$1Request::Status{workshop_id,operation_id:None}',
    ),
    (d, item) => d.code === 'INVALID_EFFECT' && item.effects.length === 0,
  )
  mutate(
    'no API reply declarations',
    'booking',
    'contract.json',
    contract((s) => {
      for (const c of s.commands) delete c.reply
    }),
    code('INVALID_REPLY'),
  )
  mutate(
    'recursive reply',
    'booking',
    'contract.json',
    contract((s) => {
      s.types.Workshop.parent = 'Fact'
    }),
    code('RECURSIVE_MODEL'),
  )
  mutate(
    'private payload in nested list',
    'booking',
    'contract.json',
    contract((s) => {
      s.types.Private = { token: 'id' }
      s.types.Item = { inner: 'Private' }
      s.types.Workshop.members = { items: 'Item', max: 3 }
    }),
    code('PRIVATE_FIELD'),
  )
  mutate(
    'unbounded reply list',
    'booking',
    'contract.json',
    contract((s) => {
      s.types.Fact.workshops = { items: 'Workshop', max: 50000 }
    }),
    code('INVALID_LIST'),
  )
  mutate(
    'public write',
    'booking',
    'contract.json',
    contract((s) => s.commands[2].scopes.push('public')),
    code('PUBLIC_WRITE'),
  )
  mutate(
    'private field in nested public record',
    'booking',
    'contract.json',
    contract((s) => (s.types.Workshop.operationId = 'id')),
    code('PRIVATE_FIELD'),
  )
  mutate(
    'recovery points to a write',
    'booking',
    'contract.json',
    contract((s) => (s.commands[2].recover = 'Prepare')),
    code('UNSAFE_RECOVERY'),
  )
  mutate(
    'decision authority in user input',
    'booking',
    'contract.json',
    contract((s) => (s.commands[2].input.approved = 'bool')),
    code('PRIVATE_FIELD'),
  )
  mutate(
    'review action widened to propose',
    'booking',
    'contract.json',
    contract((s) => s.commands[2].scopes.unshift('propose')),
    code('VERSION_REQUIRED'),
  )
  ensure('booking')
  ensure('vote')
  mutate(
    'incomplete reply schema',
    'vote',
    'contract.json',
    contract((s) => {
      delete s.commands[2].reply
    }),
    code('INVALID_REPLY'),
  )
  mutate(
    'receipt accidentally public',
    'vote',
    'contract.json',
    contract((s) => (s.output.rawReceipt = 'Receipt')),
    code('PRIVATE_FIELD'),
  )
  mutate(
    'unversioned response change',
    'vote',
    'contract.json',
    contract((s) => (s.types.Receipt.used[1] = 2)),
    code('VERSION_REQUIRED'),
  )
  mutate(
    'wrong lost-response delay',
    'vote',
    'mod.rs',
    replace('.after(180)', '.after(181)'),
    (d, item) =>
      d.path === '$.expect.requests[2].afterMs' && d.actual === 181 && item.mismatches.length === 0,
  )
  mutate(
    'fixture exception interpreted as transport',
    'vote',
    'fixture.mjs',
    replace(
      'const state = poll(user, pollId)',
      "if (action === 'vote.submit') throw new Error('private fixture detail')\n    const state = poll(user, pollId)",
    ),
    code('FIXTURE_FAILED'),
  )
  mutate(
    'missing conditional quota',
    'vote',
    'fixture.mjs',
    replace(/member\s*===\s*true/, 'member === false'),
    (d, item) => Boolean(d.path) && item.ok === false,
  )
  ensure('vote')
  ensure('supply')
  mutate(
    'positional list declaration',
    'supply',
    'contract.json',
    contract((s) => {
      s.types.Page.offers = ['Offer', 64]
    }),
    (d) => d.code === 'INVALID_TYPE' && d.path === '$.types.Page.offers',
  )
  mutate(
    'insufficient inventory',
    'supply',
    'rules.rs',
    replace('row.inventory >= quantity', 'row.inventory > quantity'),
    (d, item) =>
      item.file === 'acceptance/supply/reprice' && d.path.includes('choices') && item.mismatches.length === 0,
  )
  mutate(
    'shipping per unit',
    'supply',
    'rules.rs',
    replace('row.unit_krw * quantity + row.delivery_krw', '(row.unit_krw + row.delivery_krw) * quantity'),
    (d, item) =>
      item.file === 'acceptance/supply/reprice' && d.path.includes('choices') && item.mismatches.length === 0,
  )
  mutate(
    'nested sample null',
    'supply',
    'fixture.json',
    replace('"inventory":5', '"inventory":null'),
    (d) => d.code === 'INVALID_TYPE' && d.path === '$[0].data.offers[0].inventory',
  )
  ensure('supply')
  ensure('press')
  mutate(
    'unlisted module path',
    'press',
    'contract.json',
    contract((s) => {
      s.imports[0] = '../edition'
    }),
    (d) => d.code === 'INVALID_IMPORT' && d.path === '$.imports[0]',
  )
  mutate(
    'undeclared rule source',
    'press',
    'contract.json',
    contract((s) => {
      s.imports.push('vote')
    }),
    (d) => d.code === 'MISSING_RULES' && d.path === '$.imports[2]',
  )
  mutate(
    'duplicate imported rules',
    'press',
    'contract.json',
    contract((s) => {
      s.imports.push('edition')
    }),
    (d) => d.code === 'INVALID_IMPORT' && d.path === '$.imports[2]',
  )
  mutate(
    'direct shared registry access',
    'press',
    'mod.rs',
    (s) => s + '\nuse super::super::shared_rules;\n',
    code('RULE_BOUNDARY'),
  )
  mutate(
    'external file disguised as local module',
    'press',
    'mod.rs',
    (s) => s + '\n#[path="../vote/mod.rs"] mod other;\n',
    code('RULE_BOUNDARY'),
  )
  mutate(
    'ambient input in shared pricing rules',
    'supply',
    'rules.rs',
    (s) => s + '\nfn clock(){ let _ = std::time::SystemTime::now(); }\n',
    code('AMBIENT_INPUT'),
  )
  mutate(
    'state dependency inside a shared rule',
    'edition',
    'rules.rs',
    (s) => s + '\nuse super::State;\n',
    code('RULE_BOUNDARY'),
  )
  mutate(
    'wrong pack boundary',
    'press',
    'mod.rs',
    replace('div_ceil(100)', 'div_ceil(99)'),
    (d, item) =>
      item.file === 'acceptance/press/boundary' &&
      d.path.includes('estimate') &&
      item.mismatches.length === 0,
  )
  mutate(
    'incorrect receipt retry delay',
    'press',
    'mod.rs',
    replace('.after(150)', '.after(151)'),
    (d, item) =>
      d.path === '$.expect.requests[2].afterMs' && d.actual === 151 && item.mismatches.length === 0,
  )
  for (const [label, edit, signal] of [
    ['missing disclosure classification', (s) => s.view.columns.pop(), 'UNCLASSIFIED_FIELD'],
    [
      'private reply path in a view',
      (s) => (s.view.columns[0].path = 'market.offers[].unitKrw'),
      'INVALID_VIEW_PATH',
    ],
    ['column grant typo', (s) => (s.view.columns[0].grant = 'ownre'), 'INVALID_GRANT'],
    ['invalid quantity unit', (s) => (s.view.columns[0].unit = 'boolean'), 'INVALID_VIEW_UNIT'],
    ['binding without a change source', (s) => (s.view.watch = null), 'INVALID_TYPE'],
    ['write access and recovery disagree', (s) => (s.commands[2].grant = 'sourcing'), 'INCOMPATIBLE_GRANT'],
    ['new policy without a version', (s) => (s.view.columns[0].ko = '부수'), 'VERSION_REQUIRED'],
    [
      'versioned but unauthorized disclosure',
      (s) => {
        s.version++
        s.view.columns[8].grant = 'public'
        // Keep both grants declared and used. The public reader must
        // detect the extra supplier before any later receipt assertions.
        s.view.columns[9].grant = 'sourcing'
      },
      'VIEW_MISMATCH',
    ],
    [
      'versioned but unauthorized action',
      (s) => {
        s.version++
        s.commands[1].grant = s.commands[2].grant = 'sourcing'
      },
      'VIEW_MISMATCH',
    ],
  ]) {
    mutate(
      label,
      'press',
      'contract.json',
      contract(edit),
      (d) =>
        d.code === signal &&
        d.path?.startsWith('$') &&
        (label !== 'versioned but unauthorized disclosure' || d.path === '$[0].fields[8]'),
    )
  }
  mutate(
    'review-only outcome requested in public',
    'booking',
    'contract.json',
    contract((s) => (s.view.columns[6].grant = 'public')),
    code('PRIVATE_FIELD'),
  )
  mutate(
    'internal operation identifier requested with owner grant',
    'booking',
    'contract.json',
    contract((s) => (s.view.columns[6].path = 'operation.operationId')),
    code('PRIVATE_FIELD'),
  )
  for (const [label, action, key, reason] of [
    ['a write cannot double as a query', 'market.order', 'history', 'INVALID_QUERY'],
    ['the shared storefront is not an isolated result', 'market.history', 'storefront', 'INVALID_QUERY'],
    ['a query needs a named result', 'market.history', true, 'INVALID_TYPE'],
    ['a query cannot point to omitted data', 'market.history', 'rangeId', 'INVALID_QUERY'],
  ]) {
    mutate(label, 'market', 'contract.json',
      contract((s) => { s.commands.find((c) => c.action === action).query = key }), code(reason))
  }
  mutate(
    'shipping threshold raised only in the engine',
    'market',
    'mod.rs',
    replace('1..self.delivery.free_from_krw', '1..(self.delivery.free_from_krw + 10_000)'),
    (d, item) =>
      item.file === 'market/free' &&
      d.path === '$.expect.storefront.shippingKrw' &&
      d.expected === 0 &&
      d.actual === 3000 &&
      item.mismatches.length === 0,
  )
  const restoredMs = ensure('press')
  assert.equal(source(), input, 'Source changed during mutation probes')
  console.log(
    JSON.stringify(
      { ok: true, source: input, machine: machine(), date: new Date(), coldMs, restoredMs, detected: probes.length, probes },
      null,
      2,
    ),
  )
} finally {
  copy.close()
}
