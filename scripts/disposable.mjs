// Experiments may intentionally corrupt a contract. Only touch private
// copies created here. Never clean the caller's working tree.
import {
  symlinkSync,
  existsSync,
  cpSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { root } from '../node/paths.mjs'
import { ms, round } from './stats.mjs'

export function disposable({ synthetic = false, longPath = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), longPath ? 'kkwari second build probe-' : 'kkwari-probe-'))
  const cleanup = () => rmSync(dir, { recursive: true, force: true })
  process.once('exit', cleanup)
  for (const item of [
    'Cargo.toml',
    'Cargo.lock',
    'engine',
    'node',
    'runtime',
    'backend',
    'client',
    'adapters',
    'examples',
    'kkwari',
    'relay',
    'package.json',
    'package-lock.json',
    'publication',
    'studio',
    'scripts',
    'tests',
    'scenarios',
    'server',
    'web',
  ]) {
    if (synthetic && ['tests', 'scenarios', 'server', 'web', 'studio'].includes(item)) continue
    cpSync(root + item, join(dir, item), {
      recursive: true,
      // The scale fixture is a new application with no publication clients.
      // Keep the compiler workspace member, omit the original app's pages.
      filter: (path) =>
        !synthetic ||
        ![
          'engine/features',
          'engine/published',
          'publication/reads',
          'publication/pages',
          'publication/site.json',
        ].includes(path.slice(root.length)),
    })
  }
  if (synthetic) mkdirSync(join(dir, 'engine/features'), { recursive: true })
  // Only integration probes use the already installed, locked JS packages.
  if (!synthetic && existsSync(root + 'node_modules'))
    symlinkSync(root + 'node_modules', join(dir, 'node_modules'), 'dir')
  const run = (command, args = [], options = {}) => {
    const start = ms()
    const env = { ...process.env }
    for (const key of [
      'KKWARI_ONLY',
      'KKWARI_DEV_DIR',
      'KKWARI_SCREENSHOTS',
      'CARGO_TARGET_DIR',
      'KKWARI_PUBLIC_ENDPOINT',
      'KKWARI_PUBLIC_TOKEN',
    ])
      delete env[key]
    const result = spawnSync(command, args, {
      cwd: dir,
      env,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      timeout: 240000,
      ...options,
    })
    if (result.error) throw result.error
    return { ...result, ms: round(ms() - start) }
  }
  const kkwari = (...args) => {
    const result = run('./kkwari', [...args, '--json'])
    let data
    try {
      data = JSON.parse(result.stdout)
    } catch {
      throw new Error(
        'Invalid report for ' +
          args.join(' ') +
          ' ' +
          result.stderr.slice(-700) +
          result.stdout.slice(0, 300),
      )
    }
    return { data, ms: result.ms, status: result.status }
  }
  return {
    dir,
    run,
    kkwari,
    read: (path) => readFileSync(join(dir, path), 'utf8'),
    write: (path, text) => writeFileSync(join(dir, path), text),
    close() {
      process.removeListener('exit', cleanup)
      cleanup()
    },
  }
}
