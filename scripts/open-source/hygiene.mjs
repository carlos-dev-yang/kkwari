// Fast, read-only check before a commit. Inspect staged Git blobs only, even
// when a later working-tree edit hides a problem or introduces a symlink.
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function readIndex(cwd = resolve(import.meta.dirname, '../..')) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  const git = (args, input) => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd, input, env, maxBuffer: 64 * 1024 * 1024, stdio: 'pipe',
  })
  if (git(['rev-parse', '--show-prefix']).toString().trim()) throw Error('Not a project root')
  const entries = git(['ls-files', '-z', '--stage']).toString().split('\0').slice(0, -1).map(entry => {
    const match = /^100(?:644|755) ([a-f0-9]+) 0\t([^\r\n\t]+)$/.exec(entry)
    if (!match) throw Error('Expected regular, resolved index entries')
    return { id: match[1], file: match[2] }
  })
  const data = git(['cat-file', '--batch'], entries.map(({ id }) => id + '\n').join(''))
  let offset = 0
  const files = new Map()
  for (const { id, file } of entries) {
    const end = data.indexOf(10, offset)
    const [oid, type, size] = data.toString('ascii', offset, end).split(' ')
    offset = end + 1 + Number(size)
    if (oid !== id || type !== 'blob' || data[offset] !== 10) throw Error('Invalid index blob')
    const bytes = data.subarray(end + 1, offset++)
    files.set(file, bytes.includes(0) ? null : bytes.toString('utf8'))
  }
  return files
}

const generated = /(?:^|\/)(?:node_modules|target|dist|__pycache__|\.kkwari|\.relay|\.kkwari-init-[^/]+)\//i
const local = /(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.DS_Store|[^/]+\.(?:log|sqlite(?:-.*)?))$/i
const demo = /^(?:(?:examples\/client-kit\/)?store\.json(?:\.gallery)?|(?:examples\/club\/)?club\.json.*|examples\/club\/(?:engine|vendor)\/.*)$/i
// Flag a small set of recognizable formats. Report the line, never the match.
const sensitive = [
  ['TOKEN', /(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{30,}|\bnpm_[a-zA-Z0-9]{36}\b|\bsk-[a-zA-Z0-9_-]{35,}|\bxox[baprs]-[a-zA-Z0-9-]{20,}/],
  ['LOCAL_PATH', /\/(?:Users|home)\/[^/\s]+\/|[a-z]:[\\/]+users[\\/]+[^\\/\s]+[\\/]+|\/(?:private\/)?var\/folders\/[^/\s]+\//i],
  ['CREDENTIAL_URL', /https?:\/\/[^:/\s@]+:[^/\s@]+@/i],
  ['PRIVATE_KEY', /-----BEGIN (?:[A-Z\d]+ )*PRIVATE KEY-----/],
]

// Migration, historical measurements, and transport identifiers intentionally
// keep older names. Only apply command rules to current entry points.
const installed = /^(?:docs\/framework\/(?:booklet|README)|packages\/kkwari\/(?:HOST|README)|examples\/(?:club|renderers|standalone)\/README)(?:\.ko)?\.md$/
const overview = /^(?:(?:examples|docs)\/)?README(?:\.ko)?\.md$/
const checkoutNote = /^\*\*(?:Development checkout only|개발 저장소 전용)\*\* · `$/
const examples = ['standalone', 'renderers', 'club', 'quickstart', 'order']
const allowlist = 'scripts/framework/files.txt'
const labInput = /^(?:examples|evidence|tests|engine\/(?:features|published)|backend\/folio|packages\/kkwari\/test)(?:\/|\s|$)/i

export function audit(files, candidates = files) {
  const issues = []
  const report = (file, line, code) => issues.push({ file, line, code })
  const json = file => {
    try {
      const value = JSON.parse(files.get(file))
      if (value && typeof value === 'object' && !Array.isArray(value)) return value
    } catch {} // JSON.parse may include sensitive source text in its message.
    report(file, 1, 'INVALID_MANIFEST')
    return {}
  }
  const version = json('packages/kkwari/manifest.json').version
  const archive = 'kkwari-' + version + '.tgz'
  const scripts = json('package.json').scripts ?? {}
  let guides = 0
  for (const [file, text] of candidates) {
    if (generated.test(file) || local.test(file) || demo.test(file)) report(file, 1, 'LOCAL_FILE')
    if (text === null) continue
    const guide = installed.test(file) || overview.test(file)
    if (guide) guides++
    const app = guide && /^examples\/(club|renderers|standalone)\/README/.exec(file)
    const appScripts = app ? json('examples/' + app[1] + '/package.json').scripts ?? {} : {}
    if (!guide && file !== allowlist && !sensitive.some(([, pattern]) => pattern.test(text))) continue
    let line = 0
    for (const source of text.split('\n')) {
      line++
      for (const [code, pattern] of sensitive) if (pattern.test(source)) report(file, line, code)
      if (file === allowlist && labInput.test(source.trim())) report(file, line, 'LAB_PACKAGE_INPUT')
      if (!guide) continue
      if (/\.\/relay\b|\b(?:startRelay|useRelay|RelayError)\b/.test(source)) report(file, line, 'LEGACY_API')
      if (installed.test(file) && /\.\/kkwari(?=\s|$|`)/.test(source)) report(file, line, 'LAB_CLI')
      for (const [name] of source.matchAll(/kkwari-\d+\.\d+\.\d+[-+.\w]*\.tgz/g))
        if (name !== archive) report(file, line, 'ARCHIVE_VERSION')
      for (const match of source.matchAll(/\bnpm (?:run ([\w:-]+)|(start|test)\b)/g)) {
        const name = match[1] ?? match[2]
        const inNote = checkoutNote.test(source.slice(0, match.index)) && source[match.index + match[0].length] === '`'
        const owner = !app || name === 'pack:framework' || inNote ? scripts : appScripts
        if (!Object.hasOwn(owner, name)) report(file, line, 'UNKNOWN_SCRIPT')
      }
      for (const [, name] of source.matchAll(/\bnode ((?:scripts|examples|tests)\/[\w./-]+\.mjs)\b/g))
        if (!files.has(name)) report(file, line, 'UNKNOWN_ENTRY')
    }
  }
  for (const suffix of ['.md', '.ko.md']) {
    const index = 'examples/README' + suffix
    for (const example of examples) {
      const target = example + '/README' + suffix
      if (!files.get(index)?.includes('](' + target + ')') || !files.has('examples/' + target))
        report(index, 1, 'MISSING_EXAMPLE')
    }
  }
  return { ok: !issues.length, files: files.size, guides, issues }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = audit(readIndex())
    console.log(JSON.stringify(result))
    if (!result.ok) process.exitCode = 1
  } catch {
    console.error('Cannot inspect this Git index. Run in a full checkout with resolved, regular files.')
    process.exitCode = 1
  }
}
