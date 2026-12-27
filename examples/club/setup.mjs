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
  function collect(path, name, group) {
    const src = lstatSync(path)
    if (src.isDirectory()) {
      for (const entry of readdirSync(path)) collect(join(path, entry), join(name, entry), group)
    } else if (src.isFile() && src.nlink === 1) {
      const rule = name.endsWith('.rs') || name.endsWith('/contract.json')
      if (files.has(name) || (group && rule !== (group === 'workflows')))
        throw Error('Conflicting workflow input: ' + path)
      files.set(name, readFileSync(path))
    } else throw Error('Expected a regular file without links: ' + name)
  }
  // Split sources in the sample, standard editable features in the installed app.
  const groups = ['workflows', 'tests']
  for (const group of groups)
    if (!lstatSync(join(root, group)).isDirectory()) throw Error('Expected a directory: ' + group)
  for (const id of ['market', 'social', 'pulse', 'gallery']) {
    const dest = join('features', id)
    for (const group of groups) collect(join(root, group, id), dest, group)
    for (const file of ['contract.json', 'mod.rs', 'views.json'])
      if (!files.has(join(dest, file))) throw Error('Missing ' + id + '/' + file)
    if (![...files.keys()].some(name => name.startsWith(dest + '/cases/') && name.endsWith('.json')))
      throw Error('Missing cases for ' + id)
    if (files.has(join(dest, 'fixture.json')) === files.has(join(dest, 'fixture.mjs')))
      throw Error('Expected one fixture for ' + id)
  }
  // Write host.json last so an interrupted copy cannot look ready on the next setup.
  if (!lstatSync(join(root, 'host.json')).isFile()) throw Error('Missing club host.json')
  collect(join(root, 'host.json'), 'host.json')
  execFileSync(join(root, 'node_modules/.bin/kkwari'), ['init'], { cwd: root, stdio: 'inherit' })
  for (const [name, bytes] of files) {
    const path = join(engine, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, bytes, { flag: 'wx' })
  }
}
