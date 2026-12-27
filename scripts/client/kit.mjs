// Make an independent, editable consumer out of the exact built Worker,
// Go executable, Wasm modules, SDK and store used by the main application.
import { execFileSync } from 'node:child_process'
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { root } from '../../node/paths.mjs'
import { fingerprint, shipped } from './fingerprint.mjs'
import { exportSite } from './package-tree.mjs'
import { verifyTypes } from './types.mjs'

verifyTypes()
const src = join(root, 'dist/client')
const requested = process.argv[2]
const target = requested ? resolve(requested) : join(root, 'dist', 'kkwari-client-' + process.platform + '-' + process.arch + '.tar.gz')
const input = (name) => join(root, 'examples/client-kit', name)
const digest = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const product = fingerprint(root)
const tmp = mkdtempSync(join(dirname(target), '.kkwari-archive-'))
const stage = join(tmp, 'kkwari')
const site = join(stage, 'site')
const assets = join(site, 'assets')
const types = join(assets, 'types')
const tar = join(tmp, 'client.tar.gz')
function compile(args) {
  execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), ...args],
    { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] })
}
function buildTypes() {
  compile(['--declaration', '--emitDeclarationOnly', '--strict', '--noUncheckedIndexedAccess',
    '--allowImportingTsExtensions', '--lib', 'ES2023,DOM,DOM.Iterable', '--target', 'ES2022',
    '--module', 'NodeNext', '--rootDir', '.', '--outDir', types, 'client/readers.mts'])
  for (const source of ['client/sdk.d.mts', 'client/browser.d.mts', 'adapters/kkwari-stream.d.mts', 'adapters/controller.d.mts', 'adapters/recovery.d.mts'])
    cpSync(join(root, source), join(types, source))
  const file = join(types, 'client/readers.d.mts')
  writeFileSync(file, readFileSync(file, 'utf8').replaceAll('./contracts.mts', './contracts.mjs'))
  writeFileSync(join(assets, 'relay.d.ts'), "export * from './kkwari.js'\n")
  writeFileSync(join(assets, 'kkwari.d.ts'), "export * from './types/client/sdk.mjs'\n")
}
try {
  mkdirSync(stage)
  if (!lstatSync(join(src, 'folio')).isFile()) throw Error('Invalid Go executable')
  cpSync(join(src, 'folio'), join(stage, 'folio'))
  const manifest = join(site, 'files.json')
  const files = exportSite(join(src, 'site'), site)
  if (!files.includes('assets/kkwari.js')) throw Error('Build the SDK first with npm run build')
  for (const file of ['order.mjs', 'order.css']) {
    cpSync(input(file), join(assets, file))
    files.push('assets/' + file)
  }
  cpSync(input('room.html'), join(site, 'room.html'))
  rmSync(join(site, 'room.html.gz'), { force: true })
  writeFileSync(manifest, JSON.stringify(files.sort()))
  for (const path of ['tsconfig.json', 'README.md']) cpSync(input(path), join(stage, path))
  buildTypes()
  compile(['-p', stage])
  const kit = shipped(stage)
  const current = fingerprint(root)
  if (kit.go !== product.go || current.go !== product.go || current.site !== product.site)
    throw Error('Client changed during assembly')
  execFileSync('tar', ['-czf', tar, '-C', tmp, 'kkwari'], { env: { ...process.env, COPYFILE_DISABLE: '1' } })
  if (requested) cpSync(tar, target, { force: false, errorOnExist: true })
  else renameSync(tar, target)
  console.log(JSON.stringify({ file: target, bytes: statSync(target).size, sha256: digest(target), product, kit }))
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
