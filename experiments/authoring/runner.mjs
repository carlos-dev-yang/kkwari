import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { readFileSync, existsSync, mkdirSync, writeFileSync, appendFileSync, readdirSync } from 'node:fs'
import { brief } from './brief.mjs'

const cli = './node_modules/.bin/kkwari'
const read = path => readFileSync(path, 'utf8')

export function permissions(job, arm, name) {
  if (job === 'ui') return name === 'panel.mjs'
  const id = job === 'policy' ? 'booklet' : 'parcel'
  const file = arm === 'js' ? name : name.replace('engine/features/' + id + '/', '')
  if (arm === 'js') {
    return name === id + '.mjs' || (name.startsWith('cases/' + id + '/') &&
      /^cases\/[a-z]+\/[a-z0-9-]+\.json$/.test(name))
  }
  return name === 'engine/features/' + id + '/' + file &&
    (file === 'mod.rs' || /^cases\/[a-z0-9-]+\.json$/.test(file) ||
      (job === 'feature' && ['contract.json', 'views.json'].includes(file)))
}

function sourceFiles(arm, job) {
  if (job === 'ui') return ['panel.mjs']
  const files = []
  for (const id of ['booklet', 'parcel']) {
    const prefix = arm === 'js' ? '' : 'engine/features/' + id + '/'
    const cases = arm === 'js' ? 'cases/' + id : prefix + 'cases'
    const names = arm === 'js' ? [id + '.mjs'] : ['mod.rs', 'contract.json', 'views.json'].map(s => prefix + s)
    files.push(...names.filter(existsSync))
    if (existsSync(cases))
      files.push(...readdirSync(cases).filter(n => /^[a-z0-9-]+\.json$/.test(n)).sort().map(n => cases + '/' + n))
  }
  return files
}
function cases(arm, job) {
  const options = { encoding: 'utf8', timeout: 90000, stdio: ['ignore', 'pipe', 'pipe'] }
  if (job === 'ui') return execFileSync(process.execPath, [join(import.meta.dirname, 'observer.mjs'), arm], options)
  if (arm === 'kkwari') return execFileSync(cli, ['check', '--brief'], options)
  return execFileSync(process.execPath, [join(import.meta.dirname, 'js-check.mjs'), 'booklet',
    ...(job === 'feature' ? ['parcel'] : [])], options)
}
export function operate([op, ...paths]) {
  const { job, arm } = JSON.parse(read('setup.json'))
  const log = 'attempts.jsonl'
  const prev = existsSync(log) ? read(log).trim().split('\n').map(JSON.parse) : []
  const now = Date.now()
  if (prev.at(-1)?.op === 'finish' || prev.length >= 20 || now - prev[0]?.at > 420000)
    throw Error('Trial closed')
  if (op !== 'start' && !prev.length) throw Error('Start the trial first')
  const entry = { op, at: now }
  let result
  try {
    const files = sourceFiles(arm, job)
    if (op === 'start' && !prev.length) {
      result = [brief(job, arm), 'Files: ' + files.join(' '),
        'node work.mjs read PATH [PATH ...]  |  node work.mjs put PATH < whole-file  |  node work.mjs check  |  node work.mjs finish',
        'Use shell heredocs for put. New directories are automatic. Check after completing your solution.'].join('\n')
    } else if (op === 'read' && paths.length && paths.every(p => files.includes(p))) {
      entry.paths = paths
      result = paths.map(p => p + '\n' + read(p)).join('\n')
    } else if (op === 'put' && paths.length === 1 && permissions(job, arm, paths[0])) {
      const [file] = paths
      const body = read(0)
      if (Buffer.byteLength(body) > 16000) throw Error('File too large')
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, body)
      entry.paths = paths
      entry.bytes = Buffer.byteLength(body)
      result = 'saved'
    } else if (op === 'check' || op === 'finish') {
      entry.source = Object.fromEntries(files.filter(n => permissions(job, arm, n)).map(n => [n, read(n)]))
      if (op === 'check') result = cases(arm, job)
      else result = 'finished'
    } else throw Error('Invalid operation or path')
    entry.ok = true
  } catch (error) {
    entry.ok = false
    result = (error.stdout || error.stderr || error.message).slice(0, 2000)
    process.exitCode = 1
  }
  entry.ms = Date.now() - now
  entry.returned = Buffer.byteLength(result)
  appendFileSync(log, JSON.stringify(entry) + '\n')
  console.log(result)
}
