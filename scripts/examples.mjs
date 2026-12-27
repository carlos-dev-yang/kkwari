// Build the static examples from the same checked packages consumers receive.
// Only public client artifacts and explicit example inputs go to this origin.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { publishArtifacts } from './artifacts.mjs'
import { pathToFileURL } from 'node:url'
import { root } from '../node/paths.mjs'

export function buildExamples() {
  const assets = new Map()
  const packages = {}
  for (const name of ['index.html', 'blue.json', 'quote.html', 'prices.mjs'])
    assets.set(name, readFileSync(root + 'examples/' + name))
  for (const id of ['booking', 'vote', 'edition', 'supply', 'press', 'rates']) {
    const pkg = JSON.parse(execFileSync(root + 'kkwari', ['pack', id], { encoding: 'utf8' }))
    if (!pkg.ok || !pkg.cases || pkg.runs !== pkg.cases * 6) throw Error('Incomplete verification for ' + id)
    packages[id] = pkg
    for (const filename of Object.keys(pkg.sizes))
      assets.set(id + '/' + filename, readFileSync(root + pkg.dir + '/' + filename))
  }
  const result = publishArtifacts(root + 'dist/examples', assets, (key) => {
    const dir = 'dist/examples/' + key
    const serve = 'python3 -m http.server 4185 --bind 127.0.0.1 --directory ' + dir
    return { key, dir, serve }
  })
  return { ...result, packages, files: [...assets.keys()] }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { dir, serve } = buildExamples()
  console.log('Verified browser packages in ' + dir)
  console.log(serve)
  console.log('http://127.0.0.1:4185/')
}
