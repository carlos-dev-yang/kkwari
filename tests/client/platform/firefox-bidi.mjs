// Standalone regular macOS Firefox in a new, throw-away profile. Local pages only.
import { spawn } from 'node:child_process'
import { accessSync, constants, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { setTimeout as pause } from 'node:timers/promises'
const now = () => Math.round(performance.now())
export async function firefox(exec = '/Applications/Firefox.app/Contents/MacOS/firefox') {
  accessSync(exec, constants.X_OK)
  const profile = mkdtempSync(join(tmpdir(), 'kkwari-firefox-'))
  // Keep the diagnostic isolated from the user's tabs and personal profile.
  writeFileSync(
    join(profile, 'user.js'),
    [
      'user_pref("browser.shell.checkDefaultBrowser", false);',
      'user_pref("browser.startup.homepage", "about:blank");',
      'user_pref("browser.aboutwelcome.enabled", false);',
      'user_pref("browser.startup.firstrunSkipsHomepage", true);',
      'user_pref("browser.newtabpage.enabled", false);',
      'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
      'user_pref("toolkit.telemetry.reportingpolicy.firstRun", false);',
    ].join('\n'),
  )
  const cli = [
    '--headless',
    '--no-remote',
    '--profile',
    profile,
    '--remote-debugging-port',
    '0',
    'about:blank',
  ]
  const start = now()
  const child = spawn(exec, cli, { stdio: ['ignore', 'pipe', 'pipe'] })
  let endpoint = Promise.withResolvers(),
    connection,
    stderr = '',
    id = 0,
    session
  const close = once(child, 'close').catch((e) => {
    endpoint.reject(e)
    return null
  })
  close.then(
    () => endpoint.reject(Error('Browser stopped during start')),
    (e) => endpoint.reject(e),
  )
  child.stdout.on('data', () => {})
  child.stderr.on('data', (chunk) => {
    stderr += chunk
    const addr = stderr.match(/WebDriver BiDi listening on (ws:\/\/127\.0\.0\.1:\d+)/)
    if (addr) endpoint.resolve(addr[1] + '/session')
  })
  const pending = new Map(),
    events = []
  function timed(task, limit, what) {
    let t
    return Promise.race([
      task,
      new Promise((_, fail) => {
        t = setTimeout(() => fail(new Error('Timeout ' + what)), limit)
      }),
    ]).finally(() => clearTimeout(t))
  }
  const send = (method, params = {}) => {
    const call = Promise.withResolvers(),
      key = ++id
    pending.set(key, call)
    connection.send(JSON.stringify({ id: key, method, params }))
    return timed(call.promise, 15000, method).finally(() => pending.delete(key))
  }
  async function finish() {
    if (connection?.readyState === 1) {
      try {
        await timed(send('browser.close'), 1800, 'closing')
      } catch {}
      connection.close()
    }
    if (child.exitCode === null && !child.signalCode) {
      try {
        await timed(close, 1500, 'shutdown')
      } catch {
        child.kill('SIGTERM')
      }
    }
    try {
      await timed(close, 5000, 'process')
    } catch {
      child.kill('SIGKILL')
      await close
    }
    rmSync(profile, { recursive: true, force: true })
  }
  try {
    const address = await timed(endpoint.promise, 22000, 'start')
    connection = new WebSocket(address)
    await timed(once(connection, 'open'), 4000, 'socket')
    connection.addEventListener('message', (event) => {
      const v = JSON.parse(event.data)
      if (v.type === 'event') {
        events.push(v)
        return
      }
      if (v.type === 'error') pending.get(v.id)?.reject(Error(v.error + ' ' + v.message))
      else pending.get(v.id)?.resolve(v.result)
    })
    connection.addEventListener('close', () => {
      for (const p of pending.values()) p.reject(Error('socket closed'))
    })
    session = await send('session.new', { capabilities: { alwaysMatch: {} } })
    const started = now() - start
    await send('session.subscribe', { events: ['log.entryAdded'] })
    const first = (await send('browsingContext.getTree', {})).contexts[0].context
    const next = async () => (await send('browsingContext.create', { type: 'tab' })).context
    const page = (context) => ({
      context,
      goto: async (url) => {
        if (!/^http:\/\/127\.0\.0\.1:\d+\//.test(url)) throw Error('Local diagnostics only')
        return await send('browsingContext.navigate', { context, url, wait: 'interactive' })
      },
      size: (width, height) =>
        send('browsingContext.setViewport', { context, viewport: { width, height }, devicePixelRatio: 1 }),
      async run(fn, ...args) {
        const value = await send('script.evaluate', {
          expression:
            '(async()=>JSON.stringify(await (' + fn.toString() + ')(...' + JSON.stringify(args) + ')))()',
          target: { context },
          awaitPromise: true,
        })
        if (value.type === 'exception') throw Error(value.exceptionDetails.text)
        return value.result.value == null ? undefined : JSON.parse(value.result.value)
      },
      async wait(fn, description, ms = 6200) {
        const until = now() + ms
        do {
          const res = await this.run(fn)
          if (res) return res
          await pause(32)
        } while (now() < until)
        throw Error(
          'Waiting for ' +
            description +
            ' on ' +
            (await this.run(() => [location.href, document.body?.innerText.slice(0, 220)])),
        )
      },
      async click(find) {
        const [x, y] = await this.run(
          new Function(
            'const el=(' +
              find.toString() +
              ')();if(!el || el.disabled)throw Error("No enabled control");el.scrollIntoView({block:"center",behavior:"instant"});const b=el.getBoundingClientRect();return [Math.round(b.x+b.width/2), Math.round(b.y+b.height/2)];',
          ),
        )
        return send('input.performActions', {
          context,
          actions: [
            {
              type: 'pointer',
              id: 'mouse',
              parameters: { pointerType: 'mouse' },
              actions: [
                { type: 'pointerMove', duration: 0, x, y },
                { type: 'pointerDown', button: 0 },
                { type: 'pointerUp', button: 0 },
              ],
            },
          ],
        })
      },
    })
    return {
      name: session.capabilities.browserName,
      version: session.capabilities.browserVersion,
      started,
      events,
      page: page(first),
      newPage: async () => page(await next()),
      send,
      finish,
    }
  } catch (e) {
    console.error(stderr.slice(-910))
    await finish()
    throw e
  }
}
