import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

export async function run(cmd, args, options = {}) {
  const { stdout } = await promisify(execFile)(cmd, args, {
    encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout: 90000, ...options,
  })
  return stdout.trim()
}
