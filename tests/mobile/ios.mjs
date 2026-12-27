import '../../node/env.mjs'
import { mkdirSync, copyFileSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { run } from './run.mjs'

const bundle = 'local.kkwari.trial'
const here = fileURLToPath(new URL('.', import.meta.url))

export async function boot(page, dir, cleanup) {
  const runtime = process.env.KKWARI_IOS ?? '27-3'
  if (!/^\d+-\d+$/.test(runtime)) throw Error('Expected KKWARI_IOS=27-3 or 18-3')
  const app = join(dir, 'KkwariTrial.app')
  const devices = join(dir, 'devices')
  mkdirSync(app)
  mkdirSync(devices)
  copyFileSync(join(here, 'room.js'), join(app, 'room.js'))
  writeFileSync(join(app, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${bundle}</string>
<key>CFBundleExecutable</key><string>KkwariTrial</string>
<key>CFBundleName</key><string>KkwariTrial</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>LSRequiresIPhoneOS</key><true/>
<key>UIDeviceFamily</key><array><integer>1</integer></array>
<key>UILaunchScreen</key><dict/>
<key>UIApplicationSceneManifest</key><dict>
<key>UIApplicationSupportsMultipleScenes</key><false/>
<key>UISceneConfigurations</key><dict/>
</dict>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>`)
  await run('xcrun', ['--sdk', 'iphonesimulator', 'swiftc', '-swift-version', '5', '-parse-as-library',
    '-target', (process.arch === 'x64' ? 'x86_64' : process.arch) + '-apple-ios18.0-simulator',
    join(here, 'Trial.swift'), '-o', join(app, 'KkwariTrial')])
  const sim = (...args) => run('xcrun', ['simctl', '--set', devices, ...args], {
    env: { ...process.env, SIMCTL_CHILD_KKWARI_PAGE: page }, timeout: 150000,
  })
  const id = await sim('create', 'KkwariTrial', 'com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro',
    'com.apple.CoreSimulator.SimRuntime.iOS-' + runtime)
  if (!/^[0-9A-F-]{36}$/i.test(id)) throw Error('Unexpected device id')
  cleanup(async () => {
    await sim('shutdown', id).catch(() => {})
    await sim('delete', id)
  })
  await sim('boot', id)
  await sim('bootstatus', id, '-b')
  await sim('install', id, app)
  const show = () => sim('launch', id, bundle)
  await show()
  const files = join(await sim('get_app_container', id, bundle, 'data'), 'Documents')
  return {
    platform: 'WKWebView iOS ' + runtime.replace('-', '.'),
    read: () => readFileSync(join(files, 'events.jsonl'), 'utf8'),
    signal: (name) => writeFileSync(join(files, 'phase'), name),
    hide: () => sim('launch', id, 'com.apple.Preferences'),
    show,
    screenshot: (path) => sim('io', id, 'screenshot', path),
  }
}
