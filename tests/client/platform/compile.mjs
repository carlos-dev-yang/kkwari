import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export function compileWebKit(tmp) {
  const base = dirname(fileURLToPath(import.meta.url))
  assert.equal(process.platform, 'darwin', 'System WKWebView requires macOS')
  const path = join(tmp, 'SystemWebKit')
  execFileSync(
    'xcrun',
    [
      'swiftc',
      '-swift-version',
      '6',
      '-module-cache-path',
      join(tmp, 'cache'),
      join(base, 'SystemWebKit.swift'),
      '-o',
      path,
    ],
    { stdio: 'inherit' },
  )
  return path
}
