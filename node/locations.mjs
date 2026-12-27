import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
export const root = fileURLToPath(new URL('../', import.meta.url))
// Source assets always belong to the installation. A verifier, in its
// own process, can bind one app before loading the catalogue and fixtures.
// No project path is read from a command payload or an ambient environment.
export let application
export function bindProject(project, binary, { quiet = false } = {}) {
  if (application || !isAbsolute(project) || !isAbsolute(binary)) throw Error('Invalid application binding')
  application = Object.freeze({ root: join(project, './'), binary, quiet })
}
export const inputs = () => application?.root ?? root
export const local = () => Boolean(application || process.env.KKWARI_DEV_DIR)
export const nativeBinary = () => application?.binary ?? binaries() + 'kkwari-native'
export const binaries = () => process.env.KKWARI_DEV_DIR ?? root + 'target/release/'
