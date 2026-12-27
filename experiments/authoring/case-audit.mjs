// Secondary analysis, added after enrollment. Parse examples as data.
// Do not load participant modules or use the app to supply expected results.
import assert from 'node:assert/strict'

function classify(job, input) {
  const keys = Object.keys(input).sort().join(',')
  if (job === 'policy') {
    const n = input.pages
    if (keys !== 'pages' || !Number.isInteger(n) || n < 1 || n > 64) return 'malformed'
    if (n > 44) return 'overflow'
    return { layout: { sheets: Math.ceil(n / 4) + Number(n > 24), blanks: (4 - n % 4) % 4 } }
  }
  const n = input.copies
  if (keys !== 'copies,wrap' || !Number.isInteger(n) || n < 1 || n > 200 || typeof input.wrap !== 'boolean')
    return 'malformed'
  const perBox = input.wrap ? 9 : 12
  if (n > (input.wrap ? 36 : 48)) return 'overflow'
  return { boxes: 1 + Math.floor((n - 1) / perBox), unused: (perBox - n % perBox) % perBox }
}

function examine(job, data) {
  const { steps, expect } = JSON.parse(data)
  const action = job === 'policy' ? 'booklet.plan' : 'parcel.pack'
  const phases = ['blank']
  const classifications = []
  let last
  for (const { action: verb, input, reject } of steps) {
    assert.equal(verb, action)
    const value = classify(job, input)
    const accepted = typeof value === 'object'
    assert.equal(reject, accepted ? undefined : 'INVALID_INPUT')
    if (accepted) last = value
    phases.push(!last ? 'blank' : job === 'policy' ? 'planned' : 'packed')
    classifications.push(accepted ? 'valid' : value)
  }
  const { actions, effects, phases: declared, ...fields } = expect
  if (declared !== undefined) assert.deepEqual(declared, phases)
  if (actions !== undefined) assert.deepEqual(actions, [action])
  if (effects !== undefined) assert.deepEqual(effects, [])
  assert.deepEqual(fields, last, 'Author expectation disagrees with the written rule')
  return { classifications, steps, bytes: Buffer.byteLength(data) }
}

function covers(job, cases) {
  if (cases.length < 2) return false
  const valid = cases.flatMap(c => c.steps.filter(s => !s.reject).map(s => s.input))
  const follows = predicate => cases.some(c => c.steps.some(({input}, i) => i > 0 &&
    c.classifications[i] === 'overflow' && c.classifications[i-1] === 'valid' && predicate(input, c.steps[i-1].input)))
  return job === 'policy'
    ? [24,25].every(n => valid.some(v => v.pages === n)) && follows((now, prev) => prev.pages === 44 && now.pages === 45)
    : [true,false].every(wrap => valid.some(v => v.wrap === wrap)) && follows(() => true)
}

export function auditCases(record) {
  const { job, events, snapshots } = record
  const files = snapshots[events.at(-1).submission]
  const examples = []
  const result = {
    cases: 0, steps: 0, writtenCases: 0, malformedSteps: 0, overflowSteps: 0,
    separateFormatFiles: 0, separateFormatFileBytes: 0, contractAndViewBytes: 0,
  }
  const puts = events.filter(e => e.op === 'put' && e.ok).map(e => e.paths[0])
  // Only this frozen sample has one write per edited file. Do not apply this
  // attribution to rewrites, intermediates or unfinished work.
  assert.equal(new Set(puts).size, puts.length)
  let implementation = false
  for (const name of puts) {
    if (name.includes('cases/')) assert(!implementation, 'Cases were not all written first')
    else implementation = true
    if (/\/(contract|views)\.json$/.test(name)) result.contractAndViewBytes += Buffer.byteLength(files[name])
  }
  for (const [file, body] of Object.entries(files)) {
    if (!file.includes('cases/')) continue
    const entry = examine(job, body)
    result.cases++
    result.steps += entry.steps.length
    entry.written = puts.includes(file)
    if (entry.written) {
      result.writtenCases++
      result.malformedSteps += entry.classifications.filter(c => c === 'malformed').length
      result.overflowSteps += entry.classifications.filter(c => c === 'overflow').length
    }
    examples.push(entry)
  }
  assert(covers(job, examples))
  for (const entry of examples) {
    const [first, ...rest] = entry.classifications
    if (entry.written && first === 'valid' && rest.length && rest.every(c => c === 'malformed') &&
        covers(job, examples.filter(c => c !== entry))) {
      result.separateFormatFiles++
      result.separateFormatFileBytes += entry.bytes
    }
  }
  return result
}
