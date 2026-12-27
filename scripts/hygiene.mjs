// Check the working tree during development. With --staged, read Git blobs directly.
import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const decode = bytes => bytes.includes(0) ? null : bytes.toString('utf8')

function repository(cwd) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  const git = (args, input) => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd, input, env, maxBuffer: 64 * 1024 * 1024, stdio: 'pipe',
  })
  if (git(['rev-parse', '--show-prefix']).toString().trim()) throw Error('Not a project root')
  return git
}

export function workingTree(cwd = root) {
  const git = repository(cwd)
  const names = git(['ls-files', '--cached', '--others', '--exclude-standard', '-z'])
  const files = new Map()
  for (const file of names.toString().split('\0').filter(Boolean)) {
    const path = join(cwd, file)
    const info = lstatSync(path, { throwIfNoEntry: false })
    if (!info) continue
    if (!info.isFile()) throw Error('Expected regular source files')
    files.set(file, decode(readFileSync(path)))
  }
  return files
}

export function readIndex(cwd = root) {
  const git = repository(cwd)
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
    files.set(file, decode(bytes))
  }
  return files
}

// Git ignores are a convenience. Check staged paths independently, including
// binaries and the local data saved by Print Club.
const localPaths = [
  /(?:^|\/)(?:node_modules|target|dist|__pycache__|\.kkwari|\.relay|\.kkwari-init-[^/]*)\//i,
  /(?:^|\/)(?:playwright\/\.auth|playwright-report|test-results)\//i,
  /^docs\/screens\//i,
  /(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.DS_Store|\.club-[^/]*\.tmp)$/i,
  /\.(?:log|pyc|key|p12|pfx|har|zip|tgz|tar\.gz|sqlite(?:-[^/]*)?)$/i,
  /(?:^|\/)club-data\.json(?:\.lock)?$/i,
  /^(?:examples\/club\/)?club\.json[^/]*$/i,
  /^examples\/club\/(?:(?:engine|vendor)\/.*|club|server\/server|package-lock\.json)$/i,
]

// Flag a small set of recognizable formats. Report the line, never the match.
const sensitive = [
  ['TOKEN', /(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{30,}|\bAKIA[A-Z0-9]{16}\b|\bnpm_[a-zA-Z0-9]{36}\b|\bsk-[a-zA-Z0-9_-]{35,}|\bxox[baprs]-[a-zA-Z0-9-]{20,}/],
  ['LOCAL_PATH', /\/(?:Users|home)\/[^/\s]+\/|[a-z]:[\\/]+users[\\/]+[^\\/\s]+[\\/]+|\/(?:private\/)?var\/folders\/[^/\s]+\//i],
  ['CREDENTIAL_URL', /https?:\/\/[^:/\s@]+:[^/\s@]+@/i],
  ['PRIVATE_KEY', /-----BEGIN (?:[A-Z\d]+ )*PRIVATE KEY-----/],
]

const guidePath = /^(?:(?:docs|examples)\/)?README(?:\.ko)?\.md$|^(?:docs\/(?:framework|site)|packages\/kkwari|examples\/[^/]+)\/[^/]+\.md$/
const examples = ['standalone', 'renderers', 'club', 'booking']
const allowlist = 'scripts/framework/files.txt'
const excluded = /^(?:examples|docs|tests|engine\/(?:features|published|tests)|packages\/kkwari\/test)(?:\/|\s|$)/i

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
    if (localPaths.some(pattern => pattern.test(file))) report(file, 1, 'LOCAL_FILE')
    if (text === null) continue
    const guide = guidePath.test(file)
    if (guide) guides++
    const app = /^examples\/(club|renderers|standalone)\/README/.exec(file) ?? /^docs\/framework\/(rest)\./.exec(file)
    const appScripts = app ? json('examples/' + app[1] + '/package.json').scripts ?? {} : {}
    if (!file.endsWith('.md') && file !== allowlist && !sensitive.some(([, pattern]) => pattern.test(text))) continue
    let line = 0
    for (const source of text.split('\n')) {
      line++
      for (const [code, pattern] of sensitive) if (pattern.test(source)) report(file, line, code)
      if (file === allowlist && excluded.test(source.trim())) report(file, line, 'UNEXPECTED_PACKAGE_INPUT')
      if (file.endsWith('.md')) {
        for (const [, url] of source.matchAll(/\]\(<?([^>\s)]+)>?\)/g)) {
          if (/^(?:https?:|mailto:|#)/.test(url)) continue
          const path = join(dirname(file), decodeURIComponent(url.split('#')[0])).replace(/\/$/, '')
          if (!files.has(path) && ![...files.keys()].some(name => name.startsWith(path + '/')))
            report(file, line, 'MISSING_LINK')
        }
      }
      if (!guide) continue
      if (/\.\/(?:kkwari|relay)(?=\s|$|`)/.test(source)) report(file, line, 'UNINSTALLED_CLI')
      for (const [name] of source.matchAll(/kkwari-\d+\.\d+\.\d+[-+.\w]*\.tgz/g))
        if (name !== archive) report(file, line, 'ARCHIVE_VERSION')
      for (const match of source.matchAll(/\bnpm (?:run ([\w:-]+)|(start|test)\b)/g)) {
        const name = match[1] ?? match[2]
        const rootCommand = name === 'pack:framework' || name.startsWith('test:')
        const owner = app && !rootCommand ? appScripts : scripts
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
    const result = audit(process.argv.includes('--staged') ? readIndex() : workingTree())
    console.log(JSON.stringify(result))
    if (!result.ok) process.exitCode = 1
  } catch {
    console.error('Cannot inspect the project. Run in a full checkout with resolved, regular files.')
    process.exitCode = 1
  }
}
