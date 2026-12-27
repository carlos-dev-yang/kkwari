// Build systems get the same verdict and diagnostic as the local CLI.
// Each verifier owns its catalogue, native process and fixture state.
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('./bin.mjs', import.meta.url))
async function invoke(cmd, options) {
  if (
    options === null ||
    typeof options !== 'object' ||
    ![null, Object.prototype].includes(Object.getPrototypeOf(options))
  )
    throw TypeError('Expected kkwari options')
  const args = [cli, cmd, '--json']
  const allowed =
    cmd === 'build' ? ['project', 'against', 'brief'] : ['project', 'against', 'brief', 'feature', 'case']
  const data = Object.create(null)
  for (const key of Reflect.ownKeys(options)) {
    const { value } = Object.getOwnPropertyDescriptor(options, key)
    const good = key === 'brief' ? typeof value === 'boolean' : typeof value === 'string' && value.length > 0
    if (!allowed.includes(key) || !good) throw TypeError('Invalid kkwari option ' + String(key))
    data[key] = value
  }
  const { project = process.cwd(), feature, against, brief, case: example } = data
  if (example && (!feature || against))
    throw TypeError('A single case requires a feature and no external suite')
  if (feature !== undefined && !/^[a-z][a-z0-9]{0,31}$/.test(feature)) throw TypeError('Invalid feature name')
  if (feature) args.push(feature)
  if (example) args.push('--case=' + example)
  if (against) args.push('--against=' + against)
  if (brief) args.push('--brief')
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      args,
      { cwd: project, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error && error.code !== 1) return reject(error)
        try {
          const value = JSON.parse(stdout)
          if (value.ok !== !error) throw Error('Unexpected verifier exit status')
          resolve(value)
        } catch (cause) {
          reject(new Error('Invalid kkwari response. ' + stderr.slice(0, 400), { cause }))
        }
      },
    )
  })
}

export const check = (options = {}) => invoke('check', options)
export const build = (options = {}) => invoke('build', options)
