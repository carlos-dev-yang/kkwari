// Measurement side only. The offline reader does not run Cargo or local compilers.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { root } from '../../node/paths.mjs'
import { machine } from '../stats.mjs'
import { fingerprint } from './fingerprint.mjs'
import { source } from './source.mjs'

const version = (cmd, arg = '--version') => execFileSync(cmd, [arg], { encoding: 'utf8' }).trim()
const installed = name => JSON.parse(readFileSync(root + 'node_modules/' + name + '/package.json')).version

// Each producer is a separate CLI process. Give nested npm, ./kkwari and Cargo
// the same environment, including the "new" calls in disposable workspaces.
export function startCost(kind) {
  const bench = kind === 'build' || kind === 'build-incremental'
  for (const k of [
    'KKWARI_ONLY', 'KKWARI_PACKAGE', 'KKWARI_DEV_DIR', 'KKWARI_SCREENSHOTS', 'CARGO_TARGET_DIR',
    'RUSTC_WRAPPER', 'RUSTC_WORKSPACE_WRAPPER', 'CARGO_INCREMENTAL',
    'KKWARI_PUBLIC_ENDPOINT', 'KKWARI_PUBLIC_TOKEN',
  ]) delete process.env[k]
  if (kind !== 'growth') delete process.env.CARGO_PROFILE_DEV_INCREMENTAL
  if (kind === 'build-incremental') process.env.CARGO_PROFILE_DEV_INCREMENTAL = 'true'
  process.env.CARGO_NET_OFFLINE = 'true'
  process.env.GOPROXY = 'off'
  process.env.npm_config_offline = 'true'
  const conditions = {
    target: 'empty',
    goCache: bench ? 'private' : kind === 'check-cost' ? 'unused' : 'shared',
    devIncremental: kind === 'check-cost' ? 'both' : process.env.CARGO_PROFILE_DEV_INCREMENTAL ?? 'default',
    gzipLevel: kind === 'check-cost' ? null : 6,
    offline: true,
  }
  const provenance = { format: 'relay.cost/1', kind, source: source(), conditions }
  const tools = {
    ...machine(), cargo: version('cargo'), go: version('go', 'version'), npm: version('npm'),
    zlib: process.versions.zlib, esbuild: installed('esbuild'), typescript: installed('typescript'),
    playwright: installed('playwright'),
  }
  const created = new Date().toISOString()
  return data => {
    assert.equal(source(), provenance.source, 'Source changed during ' + kind + '. Start over on a stable tree.')
    return { ok: true, created, provenance, machine: tools, ...data }
  }
}

// npm can start a different Node executable. Compare actual negotiated bytes
// with this process's compressor before attributing a build to its toolchain.
export function baseline(dir) {
  const product = fingerprint(dir)
  const site = join(dir, 'dist/client/site')
  const gzip = readdirSync(site, { recursive: true }).filter(name => name.endsWith('.gz'))
  for (const file of ['assets/worker.js', ...Object.keys(product.modules)])
    assert.ok(gzip.includes(file + '.gz'), file + ' missing gzip representation')
  for (const file of gzip) {
    const path = join(site, file)
    assert.ok(gzipSync(readFileSync(path.slice(0, -3)), { level: 6 }).equals(readFileSync(path)),
      file + ' compression differs from the measuring Node. Check PATH and zlib.')
  }
  return product
}

export function catalogueArguments(argv) {
  assert.equal(argv[0], 'run')
  assert.equal(argv.filter(a => a === '--').length, 1)
  const prefix = argv.slice(0, argv.indexOf('--'))
  assert.ok(prefix.includes('--bin') && prefix[prefix.indexOf('--bin') + 1] === 'kkwari-catalog')
  assert.ok(!prefix.includes('--sources'), '--sources must follow the Cargo argument separator')
  const args = argv.slice(argv.indexOf('--') + 1)
  const sources = args[0] === '--sources'
  const contracts = sources ? args.slice(1) : args
  assert.ok(contracts.length && contracts.every(name => /^[a-z][a-z0-9]{0,31}$/.test(name)), 'catalogue argument')
  assert.equal(new Set(contracts).size, contracts.length)
  return { contracts, sources }
}

// Observe actual Cargo arguments and rustc crate compilations only for the
// authoring commands. The wrappers forward the original arguments unchanged.
// They never run during the measured browser builds or market checks.
export function catalogueProbe(lab) {
  const bin = join(lab.dir, '.cost-probe')
  mkdirSync(bin)
  const log = join(bin, 'trace')
  const wrapper = (name, text) => writeFileSync(join(bin, name), '#!/bin/sh\nset -eu\n' + text, { mode: 0o755 })
  wrapper('cargo', `
printf '%s\\0' "$@" >> "$KKWARI_COST_TRACE.args"
PATH="$KKWARI_COST_PATH"
export PATH
exec cargo "$@"
`)
  wrapper('rustc-probe', `
if [ "$2" = "--crate-name" ]; then printf '%s\\n' "$3" >> "$KKWARI_COST_TRACE"; fi
exec "$@"
`)
  const env = {
    ...process.env, KKWARI_COST_PATH: process.env.PATH, PATH: bin + delimiter + process.env.PATH,
    RUSTC_WRAPPER: join(bin, 'rustc-probe'), KKWARI_COST_TRACE: log,
  }
  return (command, args) => {
    writeFileSync(log, '')
    writeFileSync(log + '.args', '')
    const run = lab.run(command, args, { env })
    if (run.status !== 0) return run
    const argv = readFileSync(log + '.args', 'utf8').split('\0').slice(0, -1)
    const catalog = catalogueArguments(argv)
    const crates = readFileSync(log, 'utf8').split('\n').filter(Boolean).sort()
    return { ...run, trace: { ...catalog, crates } }
  }
}
