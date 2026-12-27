// Lifetime and credentials of the local Go child belong to the host.
// No tokens on the command line, in a browser, or in the QA trace.
import { execFileSync, spawn } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { mkdirSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { root } from '../../node/paths.mjs'

export function buildGo() {
  const bin = join(root, 'target/folio/server')
  mkdirSync(dirname(bin), { recursive: true })
  execFileSync('go', ['build', '-trimpath', '-o', bin, '.'], {
    cwd: join(root, 'backend/folio'),
    stdio: 'inherit',
  })
  return bin
}
export async function startGo({ file, bin = buildGo(), port = 0, delivery = {}, gallery = false }) {
  const db = resolve(file)
  mkdirSync(dirname(db), { recursive: true })
  const args = ['-db', db, '-port', String(port), '-managed']
  if (typeof gallery !== 'boolean') throw new TypeError('Expected a gallery flag')
  if (gallery) args.push('-gallery')
  // Preserve configuration as text until the Go CLI parses it. A missing
  // option selects the server default. An empty or malformed value is an error.
  const flags = { freeFromKrw: '-free-from-krw', feeKrw: '-fee-krw' }
  if (
    delivery === null ||
    typeof delivery !== 'object' ||
    Object.getPrototypeOf(delivery) !== Object.prototype
  )
    throw new TypeError('Invalid delivery configuration')
  for (const [name, value] of Object.entries(delivery)) {
    if (!Object.hasOwn(flags, name)) throw new TypeError('Unknown delivery parameter')
    if (value === undefined) continue
    if (typeof value !== 'string') throw new TypeError('Expected a decimal argument for ' + name)
    args.push(flags[name], value)
  }
  const child = spawn(bin, args, {
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const done = once(child, 'exit').catch(() => [])
  const close = async () => {
    if (child.exitCode === null) {
      child.stdin.end()
      const timer = setTimeout(() => child.kill('SIGTERM'), 4500).unref()
      await done
      clearTimeout(timer)
    }
  }
  child.stdin.on('error', () => {})
  const lines = createInterface({ input: child.stdout })
  let timer
  try {
    const first = await Promise.race([
      once(lines, 'line'),
      done.then(() => {
        throw Error('Go API stopped during startup. Check the database lock and port.')
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Go startup timeout')), 10000)
      }),
    ])
    const { keys, url, galleryKeys } = JSON.parse(first[0])
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url) || !keys.events) throw Error('Invalid local API')
    return { keys, url, close, done, ...(gallery ? { galleryKeys } : {}) }
  } catch (error) {
    await close()
    throw error
  } finally {
    clearTimeout(timer)
    lines.close()
  }
}
