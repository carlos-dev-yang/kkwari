// Only a fresh copy needs templates. After init the editable app lives in engine/.
import { execFileSync } from 'node:child_process'
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const root = import.meta.dirname
const engine = join(root, 'engine')
const exists = lstatSync(engine, { throwIfNoEntry: false })
if (exists) {
  if (!exists.isDirectory() || !lstatSync(join(engine, 'host.json'), { throwIfNoEntry: false })?.isFile())
    throw Error('Existing engine must have its own host.json. Check your changes before continuing.')
} else {
  // Read the entire source set before initializing. Never follow a template link.
  const files = new Map()
  function collect(path, name) {
    const src = lstatSync(path)
    if (src.isDirectory()) {
      for (const entry of readdirSync(path)) collect(join(path, entry), join(name, entry))
    } else if (src.isFile() && src.nlink === 1) {
      files.set(name, readFileSync(path))
    } else throw Error('Expected a regular file without links: ' + name)
  }
  if (!lstatSync(join(root, 'workflows')).isDirectory() || !lstatSync(join(root, 'host.json')).isFile())
    throw Error('Missing club workflows or host.json')
  collect(join(root, 'host.json'), 'host.json')
  for (const id of ['market', 'social', 'pulse', 'gallery']) {
    collect(join(root, 'workflows', id), join('features', id))
    for (const file of ['contract.json', 'mod.rs', 'views.json'])
      if (!files.has(join('features', id, file))) throw Error('Missing ' + id + '/' + file)
  }
  execFileSync(join(root, 'node_modules/.bin/kkwari'), ['init'], { cwd: root, stdio: 'inherit' })
  for (const [name, bytes] of files) {
    const path = join(engine, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, bytes, { flag: 'wx' })
  }
}
