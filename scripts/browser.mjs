import '../node/env.mjs'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

// Standard local Playwright first. A preinstalled copy can be selected
// without changing the application dependency graph.
export async function launch(name, { noWindowAnimation = false, ...options } = {}) {
  const require = createRequire(import.meta.url)
  const path = process.env['KKWARI_PLAYWRIGHT_' + name.toUpperCase()]
  let playwright
  if (path) playwright = require(path)
  else {
    try {
      playwright = require('playwright')
    } catch {
      const bundled = join(
        homedir(),
        '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright',
      )
      try {
        playwright = require(bundled)
      } catch {
        throw new Error(
          'Install the Playwright dev dependency or set KKWARI_PLAYWRIGHT_' + name.toUpperCase(),
        )
      }
    }
  }
  const config = { headless: true, timeout: 15000, ...options }
  if (!noWindowAnimation) return playwright[name].launch(config)
  // Only the repeated new-window control opts into this process-local
  // AppKit argument. Never change system preferences or the browser cache.
  // https://github.com/microsoft/playwright/issues/42385
  if (name !== 'webkit' || process.platform !== 'darwin' || !config.headless || config.executablePath) {
    throw Error('Window animation control requires the installed headless macOS WebKit')
  }
  const dir = mkdtempSync(join(tmpdir(), 'kkwari-window-control-'))
  try {
    const executablePath = join(dir, 'launch')
    writeFileSync(
      executablePath,
      '#!/bin/sh\nset -eu\nexec "$WK_TEST_BINARY" "$@" -NSAutomaticWindowAnimationsEnabled NO\n',
      { mode: 0o700, flag: 'wx' },
    )
    return await playwright.webkit.launch({
      ...config,
      executablePath,
      env: { ...(config.env ?? process.env), WK_TEST_BINARY: playwright.webkit.executablePath() },
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
