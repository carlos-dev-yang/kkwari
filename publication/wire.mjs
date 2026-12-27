// Pure v1 transport constraints. The Rust compiler decides which actions
// and fields may be published. A recipient can check a published document
// without that authority, the engine or a dynamically compiled JSON validator.
import schema from './document-v1.schema.json' with { type: 'json' }
import { fail, trustedUrl } from './values.mjs'

function cleanText(value, path) {
  if (
    typeof value !== 'string' ||
    !value ||
    value.trim() !== value ||
    /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value)
  )
    fail('INVALID_PUBLIC_TEXT', path)
}

// Protocol 1 timestamps carry a timezone. Reject impossible dates instead
// of allowing the platform's date parser to move them into another month.
function instant(value, path) {
  const parts =
    /^([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2})(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(
      value,
    )
  if (
    !parts ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(parts[1] + 'Z').toISOString().slice(0, 19) !== parts[1]
  )
    fail('INVALID_PUBLIC_TIME', path)
}

// Caller has already verified the column descriptions. A JSON Schema alone
// cannot express that each row must match its sibling column names and units.
export function checkRows(doc) {
  const { columns, rows } = doc
  if (!Array.isArray(rows)) fail('INVALID_DOCUMENT', '$.rows')
  for (const [i, row] of rows.entries()) {
    const path = '$.rows[' + i + ']'
    if (
      row === null ||
      typeof row !== 'object' ||
      Array.isArray(row) ||
      Object.keys(row).length !== columns.length ||
      columns.length === 0
    )
      fail('INVALID_PROJECTION', path)
    for (const { name, unit } of columns) {
      const v = row[name],
        at = path + '.' + name
      if (!Object.hasOwn(row, name)) fail('INVALID_PROJECTION', path)
      if (unit === 'text' || unit === 'time') {
        cleanText(v, at)
        if (unit === 'time') instant(v, at)
      } else if (!Number.isSafeInteger(v) || v < 0) fail('INVALID_PROJECTION', at)
    }
    if (
      Object.hasOwn(row, 'startsAt') &&
      Object.hasOwn(row, 'endsAt') &&
      Date.parse(row.startsAt) >= Date.parse(row.endsAt)
    )
      fail('INVALID_PUBLIC_TIME', path + '.endsAt')
  }
}

function ensure(condition, path) {
  if (!condition) fail('INVALID_DOCUMENT', path)
}

function record(obj, required, path) {
  ensure(obj !== null && typeof obj === 'object' && !Array.isArray(obj), path)
  for (const name of required) ensure(Object.hasOwn(obj, name), path + '.' + name)
  ensure(Object.keys(obj).length === required.length, path)
}

// Use the published schema for the closed keys and vocabulary. No defaults,
// conversion or eval. Run this before publication and before refreshing a UI.
export function checkDocument(doc) {
  const { properties: p, definitions, required } = schema
  const page = doc?.kind === 'page'
  record(doc, page ? [...required, 'image'] : required, '$')
  ensure(doc.protocol === p.protocol.const, '$.protocol')
  ensure(p.kind.enum.includes(doc.kind), '$.kind')
  ensure(
    typeof doc.revision === 'string' && new RegExp(p.revision.pattern).test(doc.revision),
    '$.revision',
  )
  ensure(typeof doc.demo === 'boolean', '$.demo')
  ensure(definitions.lang.enum.includes(doc.lang), '$.lang')
  trustedUrl(doc.url, '$.url')
  cleanText(doc.title, '$.title')
  cleanText(doc.summary, '$.summary')
  ensure(Array.isArray(doc.paragraphs), '$.paragraphs')
  doc.paragraphs.forEach((text, i) => cleanText(text, '$.paragraphs[' + i + ']'))
  if (page) {
    const image = doc.image
    record(image, p.image.required, '$.image')
    trustedUrl(image.url, '$.image.url')
    cleanText(image.alt, '$.image.alt')
    for (const key of ['width', 'height'])
      ensure(Number.isSafeInteger(image[key]) && image[key] >= 1, '$.image.' + key)
  }
  for (const key of ['links', 'translations', 'columns']) {
    const collection = doc[key]
    const spec = p[key].items
    const names = new Set()
    ensure(Array.isArray(collection), '$.' + key)
    for (const [i, entry] of collection.entries()) {
      const path = '$.' + key + '[' + i + ']'
      record(entry, spec.required, path)
      if (key === 'columns') {
        const { name, unit } = entry
        ensure(
          typeof name === 'string' &&
            new RegExp(spec.properties.name.pattern).test(name) &&
            !names.has(name),
          path + '.name',
        )
        names.add(name)
        ensure(spec.properties.unit.enum.includes(unit), path + '.unit')
        cleanText(entry.label, path + '.label')
      } else {
        trustedUrl(entry.url, path + '.url')
        if (key === 'links') cleanText(entry.title, path + '.title')
        else ensure(definitions.lang.enum.includes(entry.lang), path + '.lang')
      }
    }
  }
  checkRows(doc)
}
