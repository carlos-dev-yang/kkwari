// Assemble a local review directory. No build, install, network request or publish.
import { execFileSync } from 'node:child_process'
import { copyFileSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { checkPages, downloadHelp, pages as ids } from './render.mjs'

const pkg = 'kkwari-0.4.0.tgz'
const names = { package: pkg, club: 'print-club.zip' }
const pages = ids.map(id => id + '.html')
const assets = ['site.css', 'site.js', 'physalis.webp']
const usage = 'node docs/site/export.mjs NEW_DIRECTORY [--package PACKAGE.tgz] [--club PRINT_CLUB.zip]'

function requireFile(path) {
  if (!lstatSync(path).isFile()) throw Error('Expected a regular file, not a directory or link')
  return path
}

function checkPackage(data) {
  const source = execFileSync('tar', ['-xOzf', '-', 'package/package.json'], { input: data, encoding: 'utf8' })
  const manifest = JSON.parse(source)
  if (manifest.name !== 'kkwari' || manifest.version !== '0.4.0' || manifest.private !== true)
    throw Error('Expected the private kkwari 0.4.0 package')
}

// Only supply trusted archives from the local review build. Read required
// members directly, without extracting an app or executing its scripts.
function checkClub(path, tarball) {
  const z = (...args) => execFileSync('unzip', args, { maxBuffer: 16 * 1024 * 1024 })
  z('-tq', path)
  const files = z('-Z1', path).toString().trimEnd().split('\n')
  const roots = files.filter(f => /(^|\/)package\.json$/.test(f))
  if (roots.length !== 1 || new Set(files).size !== files.length ||
    files.some(f => /(^\/|\\|[\x00-\x1f*?\[\]]|(?:^|\/)(?:\.{1,2}|\.git|\.kkwari|\.env(?:\.[^/]*)?|club\.json|node_modules|target|dist)(?:\/|$))/.test(f)))
    throw Error('Expected a single Print Club source directory without local data or build outputs')
  const root = roots[0].slice(0, -'package.json'.length)
  const needed = [
    'host.json', 'package-lock.json', 'setup.mjs', 'web/index.html', 'web/style.css', 'server/go.mod', 'server/main.go',
    ...['market', 'social', 'pulse', 'gallery'].map(id => 'workflows/' + id + '/mod.rs'), 'vendor/' + pkg,
  ]
  for (const file of needed) if (!files.includes(root + file)) throw Error('Missing Print Club file ' + file)
  const manifest = JSON.parse(z('-p', path, roots[0]))
  if (manifest.name !== 'print-club' || !manifest.private || manifest.devDependencies?.kkwari !== 'file:vendor/' + pkg)
    throw Error('Expected the private Print Club npm app')
  const embedded = z('-p', path, root + 'vendor/' + pkg)
  if (tarball && !tarball.equals(embedded)) throw Error('The two packages differ. Use one review build.')
  if (!tarball) checkPackage(embedded)
}

function page(file, ko, downloads) {
  const sourcePath = (ko ? 'ko/' : '') + file
  const source = readFileSync(requireFile(join(import.meta.dirname, sourcePath)), 'utf8')
  return source.replace(/<!-- optional:(package|club) -->/g, (_, key) => {
    if (!downloads[key]) return ''
    const path = 'downloads/' + names[key]
    const href = (ko ? '../' : '') + path
    const { text, action, web } = downloadHelp(ko ? 'ko' : 'en', key, names[key])
    return `<div class="bundle-file">
          <code>${path}</code>
          ${action}
          <noscript>${web}</noscript>
          <template><a class="download" href="${href}" download>${text}</a></template>
        </div>`
  })
}

function assemble() {
  const { positionals, values } = parseArgs({
    options: { package: { type: 'string' }, club: { type: 'string' } },
    allowPositionals: true,
  })
  if (positionals.length !== 1 || !positionals[0]) throw Error(usage)
  checkPages()
  const out = resolve(positionals[0])
  if (lstatSync(out, { throwIfNoEntry: false })) throw Error('Choose a new output directory')
  // Exclusive creation avoids overwriting an existing tree or retaining stale downloads.
  mkdirSync(out)
  try {
    mkdirSync(join(out, 'ko'))
    mkdirSync(join(out, 'assets'))
    for (const file of assets) copyFileSync(requireFile(join(import.meta.dirname, 'assets', file)), join(out, 'assets', file))
    const downloads = Object.create(null)
    if (Object.keys(values).length) mkdirSync(join(out, 'downloads'))
    for (const [key, input] of Object.entries(values)) {
      downloads[key] = join(out, 'downloads', names[key])
      copyFileSync(requireFile(resolve(input)), downloads[key])
    }
    const tarball = downloads.package && readFileSync(downloads.package)
    if (tarball) checkPackage(tarball)
    if (downloads.club) checkClub(downloads.club, tarball)
    for (const file of pages) {
      for (const ko of [false, true]) writeFileSync(join(out, ko ? 'ko' : '', file), page(file, ko, downloads))
    }
    console.log('Private review · ' + 2 * pages.length + ' pages, ' + assets.length + ' assets, ' + Object.keys(downloads).length + ' downloads')
  } catch (error) {
    rmSync(out, { recursive: true, force: true })
    throw error
  }
}

try {
  assemble()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
