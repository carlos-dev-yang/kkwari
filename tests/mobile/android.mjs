import '../../node/env.mjs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { run } from './run.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const pkg = 'local.kkwari.trial'
const sdk = process.env.ANDROID_HOME || join(homedir(), 'Library/Android/sdk')
const jdk = process.env.JAVA_HOME
const tools = join(sdk, 'build-tools', process.env.KKWARI_TOOLS || '36.1.0')
const api = join(sdk, 'platforms/android-35/android.jar')
const emulator = process.env.KKWARI_EMULATOR || join(sdk, 'emulator/emulator')

async function build(dir, env) {
  const exec = (command, ...args) => run(command, args, { cwd: dir, env })
  const tool = (cmd, ...args) => exec(join(tools, cmd), ...args)
  for (const folder of ['dex', 'classes', 'assets']) mkdirSync(join(dir, folder))
  copyFileSync(join(here, 'room.js'), join(dir, 'assets/room.js'))
  writeFileSync(join(dir, 'AndroidManifest.xml'), `<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${pkg}">
  <uses-permission android:name="android.permission.INTERNET"/>
  <application android:debuggable="true" android:usesCleartextTraffic="true" android:allowBackup="false"
    android:theme="@android:style/Theme.Material.Light.NoActionBar">
    <activity android:name=".Trial" android:exported="true" android:launchMode="singleTask"/>
  </application>
</manifest>`)
  await exec('javac', '--release', '11', '-classpath', api, '-d', 'classes', join(here, 'Trial.java'))
  const classes = readdirSync(join(dir, 'classes'), { recursive: true }).filter((file) => file.endsWith('.class'))
  await tool('d8', '--lib', api, '--min-api', '30', '--output', 'dex', ...classes.map((file) => 'classes/' + file))
  await tool('aapt2', 'link', '-o', 'base.apk', '-I', api, '--manifest', 'AndroidManifest.xml',
    '-A', 'assets', '--min-sdk-version', '30', '--target-sdk-version', '35')
  await exec('jar', 'uf', 'base.apk', '-C', 'dex', 'classes.dex')
  await tool('zipalign', '-f', '4', 'base.apk', 'test.apk')
  const ephemeral = { ...env, LOCAL_KEY: randomUUID() }
  await run('keytool', ['-genkeypair', '-alias', 'local', '-keyalg', 'RSA', '-keystore', 'debug.p12',
    '-storepass:env', 'LOCAL_KEY', '-dname', 'CN=LocalTrial', '-validity', '1'], { cwd: dir, env: ephemeral })
  await run(join(tools, 'apksigner'), ['sign', '--ks', 'debug.p12', '--ks-pass', 'env:LOCAL_KEY', 'test.apk'],
    { cwd: dir, env: ephemeral })
}

async function free(port = 0) {
  const listener = createServer().listen(port, '127.0.0.1')
  try {
    await once(listener, 'listening')
    return listener.address().port
  } catch (e) {
    if (e.code === 'EADDRINUSE') return 0
    throw e
  } finally {
    listener.close()
  }
}

async function pair() {
  for (let port = 5584; port >= 5554; port -= 2) {
    if (await free(port) && await free(port + 1)) return port
  }
  throw Error('No free emulator port pair')
}

async function create(dir, env, image) {
  const child = spawn(join(sdk, 'cmdline-tools/latest/bin/avdmanager'),
    ['create', 'avd', '-n', 'KkwariTrial', '-d', 'pixel_7', '-k', 'system-images;' + image,
      '-p', join(dir, 'avd/KkwariTrial.avd')], { env, cwd: dir, stdio: ['pipe', 'ignore', 'inherit'], timeout: 90000 })
  child.stdin.on('error', () => {})
  child.stdin.end('no\n')
  const [code] = await once(child, 'exit')
  if (code !== 0) throw Error('avdmanager failed')
  // Some avdmanager releases write target=android-0 for fractional API
  // levels. Derive the emulator's integer target from the chosen image.
  // Never change the image, SDK contents or any existing device.
  const ini = join(dir, 'avd/KkwariTrial.ini')
  const config = readFileSync(ini, 'utf8')
  const level = image.split(';')[0].slice('android-'.length)
  const major = level.split('.')[0]
  const repair = /^target=android-0$/m.test(config)
  if (repair) {
    const prop = readFileSync(join(sdk, 'system-images', ...image.split(';'), 'build.prop'), 'utf8')
    if (prop.match(/^ro\.build\.version\.sdk=(\d+)$/m)?.[1] !== major ||
        prop.match(/^ro\.build\.version\.sdk_full=([\d.]+)$/m)?.[1] !== level)
      throw Error('Unrecognized system image version for ' + image)
    writeFileSync(ini, config.replace(/^target=android-0$/m, 'target=android-' + major))
  }
  return { level, major, repair }
}

export async function boot(page, dir, cleanup) {
  if (!jdk) throw Error('Set JAVA_HOME to the local JDK')
  const image = process.env.KKWARI_ANDROID || 'android-34;google_apis;arm64-v8a'
  if (!/^android-[0-9.]+;[a-z_]+;[a-z0-9_-]+$/.test(image) ||
      !existsSync(join(sdk, 'system-images', ...image.split(';'), 'system.img'))) throw Error('Missing image ' + image)
  for (const folder of ['prefs', 'avd']) mkdirSync(join(dir, folder))
  const server = String(await free())
  const port = await pair()
  const serial = 'emulator-' + port
  const env = { ...process.env, HOME: dir, JAVA_HOME: jdk, PATH: join(jdk, 'bin') + ':' + process.env.PATH,
    ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk, ANDROID_USER_HOME: join(dir, 'prefs'),
    ANDROID_EMULATOR_HOME: join(dir, 'prefs'), ANDROID_AVD_HOME: join(dir, 'avd'), ANDROID_ADB_SERVER_PORT: server,
    ADB_SERVER_SOCKET: 'tcp:localhost:' + server }
  const adb = (...args) => run(join(sdk, 'platform-tools/adb'), ['-P', server, ...args], { cwd: dir, env })
  const device = (...args) => adb('-s', serial, ...args)
  await build(dir, env)
  const target = await create(dir, env, image)
  await adb('--one-device', serial, 'start-server')
  cleanup(() => adb('kill-server'))
  const version = (await run(emulator, ['-version'], { env })).match(/emulator version ([0-9.]+)/i)?.[1]
  const gpu = Number.parseInt(version, 10) >= 37 ? 'swiftshader' : 'swiftshader_indirect'
  const child = spawn(emulator, ['-avd', 'KkwariTrial', '-port', String(port),
    '-no-window', '-no-boot-anim', '-no-snapshot', '-no-audio', '-no-metrics', '-gpu', gpu,
    '-cores', '3', '-memory', '2560', '-accel', 'on', ...(process.env.KKWARI_TRACE_AVD ? ['-show-kernel'] : [])],
    { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] })
  const done = once(child, 'exit')
  let info = ''
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (data) => {
      info = (info + data).slice(-2400)
      if (process.env.KKWARI_TRACE_AVD) process.stderr.write(data)
    })
  }
  cleanup(async () => {
    if (child.exitCode === null && !child.signalCode) {
      child.kill('SIGTERM')
      const timer = setTimeout(() => child.kill('SIGKILL'), 15000)
      try { await done } finally { clearTimeout(timer) }
    }
  })
  const start = performance.now()
  for (;;) {
    // New Play Store images may decompress their system packages at first
    // boot. Bound this separately from every application-level deadline.
    if (child.exitCode !== null || child.signalCode || performance.now() - start > 720000)
      throw Error('Emulator startup failed. ' + info)
    if ((await device('shell', 'getprop', 'sys.boot_completed').catch(() => '')) === '1') break
    await delay(600)
  }
  const name = await device('emu', 'avd', 'name')
  if (name.split(/\r?\n/)[0] !== 'KkwariTrial') throw Error('Unexpected emulator')
  const property = (suffix) => device('shell', 'getprop', 'ro.build.version.' + suffix)
  const versionCode = await property('sdk')
  const observed = await property('sdk_full') || versionCode
  if (versionCode !== target.major || observed !== target.level)
    throw Error('Booted API ' + observed + ' instead of ' + target.level)
  const portName = 'tcp:' + new URL(page).port
  await device('reverse', portName, portName)
  await device('install', 'test.apk')
  const show = () => device('shell', 'am', 'start', '-W', '-n', pkg + '/.Trial', '--es', 'url', page)
  await show()
  return {
    platform: 'Android WebView ' + image + ' (Emulator ' + version + ')',
    runtime: { observed, targetRepaired: target.repair, release: await property('release') },
    read: async () => {
      const line = await device('exec-out', 'run-as', pkg, 'cat', 'files/events.jsonl')
      return line.startsWith('{') ? line : ''
    },
    signal: (phase) => device('shell', `run-as ${pkg} sh -c 'echo ${phase} > files/phase'`),
    hide: () => device('shell', 'input', 'keyevent', 'KEYCODE_HOME'),
    show,
    screenshot: async (path) => {
      await device('shell', 'screencap', '-p', '/data/local/tmp/trial.png')
      await device('pull', '/data/local/tmp/trial.png', path)
    },
  }
}
