import '../../../node/env.mjs'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { setTimeout as pause } from 'node:timers/promises'
export async function embedded(helper = process.env.KKWARI_WK_HELPER) {
  const t = performance.now(),
    events = [],
    messages = new Map()
  if (!helper) throw Error('Set KKWARI_WK_HELPER to compiled SystemWebKit')
  const child = spawn(helper, [], { stdio: ['pipe', 'pipe', 'inherit'] })
  const done = once(child, 'close').catch((error) => {
    for (const { reject } of messages.values()) reject(error)
    return [-1]
  })
  let id = 0
  done.then(([rc]) => {
    for (const { reject } of messages.values()) reject(Error('WKWebView stopped ' + rc))
  })
  createInterface({ input: child.stdout }).on('line', (line) => {
    const r = JSON.parse(line)
    if (r.event) events.push({ method: 'log.entryAdded', params: { level: 'error', text: r.event } })
    else if (r.error) messages.get(r.id)?.reject(Error(r.error))
    else messages.get(r.id)?.resolve(r.result)
  })
  async function call(cmd, view, args = {}) {
    const i = ++id,
      waiter = Promise.withResolvers()
    messages.set(i, waiter)
    const timer = setTimeout(() => waiter.reject(Error('timeout ' + cmd)), 12000)
    child.stdin.write(JSON.stringify({ id: i, view, cmd, ...args }) + '\n')
    try {
      return await waiter.promise
    } finally {
      clearTimeout(timer)
      messages.delete(i)
    }
  }
  async function finish() {
    if (child.exitCode === null) {
      try {
        await call('finish')
      } catch {
        child.kill('SIGTERM')
      }
      await done
    }
  }
  async function newPage() {
    const view = await call('new')
    return {
      close: () => call('close', view),
      size: (width, height) => call('size', view, { width, height }),
      async goto(url) {
        await call('go', view, { url })
        await this.wait(
          new Function(
            'return document && document.readyState!=="loading" && ' +
              'location.href===' +
              JSON.stringify(url),
          ),
          'load ' + url,
          8000,
        )
      },
      run: (fn, ...a) =>
        call('run', view, { source: '(' + fn.toString() + ')(...' + JSON.stringify(a) + ')' }),
      async wait(fn, label, ms = 6400) {
        const start = performance.now()
        do {
          const result = await this.run(fn)
          if (result) return result
          await pause(24)
        } while (performance.now() - start < ms)
        throw Error(
          'Not observed ' +
            label +
            ' ' +
            (await this.run(() => [document.title, document.body?.innerText.slice(0, 133)])),
        )
      },
      click(fn) {
        return this.run(
          new Function(
            'const el=(' + fn.toString() + ')();if(!el||el.disabled)throw Error("Unavailable");el.click()',
          ),
        )
      },
    }
  }
  try {
    const version = await call('ready'),
      page = await newPage()
    return {
      name: 'system-wk',
      version,
      started: Math.round(performance.now() - t),
      events,
      page,
      newPage,
      finish,
    }
  } catch (e) {
    await finish()
    throw e
  }
}
