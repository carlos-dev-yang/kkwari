import { chromium, firefox, webkit } from 'playwright'

const engines = { chromium, firefox, webkit }

export function launch(name, options = {}) {
  if (!Object.hasOwn(engines, name)) throw Error('Unknown Playwright browser: ' + name)
  return engines[name].launch({ headless: true, timeout: 15000, ...options })
}
