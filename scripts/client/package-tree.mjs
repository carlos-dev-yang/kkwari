// Copy only the build manifest, never an entire developer's site directory.
// Each path component must be a real file/directory in the build.
import { lstatSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'

export function exportSite(src, out) {
  const invalid = (path) => { throw Error('Invalid client asset: ' + path) }
  const read = (file) => {
    const path = join(src, file)
    if (!lstatSync(path).isFile()) invalid(file)
    return readFileSync(path)
  }
  if (!lstatSync(src).isDirectory()) invalid(src)
  const files = JSON.parse(read('files.json'))
  if (!Array.isArray(files) || new Set(files).size !== files.length) invalid('files.json')
  for (const file of files) {
    if (typeof file !== 'string' || !/^(?:[\w-]+\/)*[\w-]+\.[a-z0-9]+$/.test(file)) invalid(file)
    let parent = src
    for (const dir of file.split('/').slice(0, -1)) {
      parent = join(parent, dir)
      if (!lstatSync(parent).isDirectory()) invalid(file)
    }
    const original = read(file)
    const path = join(out, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, original, { flag: 'wx' })
    if (!lstatSync(join(src, file + '.gz'), { throwIfNoEntry: false })) continue
    const zipped = read(file + '.gz')
    if (!gunzipSync(zipped).equals(original)) throw Error('Invalid gzip for ' + file)
    writeFileSync(path + '.gz', zipped, { flag: 'wx' })
  }
  return files
}
