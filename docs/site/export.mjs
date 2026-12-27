// Copy just the offline HTML and the assets the pages use.
import { copyFileSync, lstatSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { checkPages, pages } from './render.mjs'

function exportSite() {
  const [directory, ...extra] = process.argv.slice(2)
  if (!directory || directory.startsWith('-') || extra.length) throw Error('Usage: node docs/site/export.mjs NEW_DIRECTORY')
  checkPages()
  const assets = ['site.css', 'site.js', 'physalis.webp']
  const files = [
    ...pages.flatMap(page => [page + '.html', 'ko/' + page + '.html']),
    ...assets.map(asset => 'assets/' + asset),
  ]
  if (!lstatSync(join(import.meta.dirname, 'assets')).isDirectory()) throw Error('Expected docs/site/assets directory')
  const output = resolve(directory)
  // Create exclusively before copying. Never remove or overwrite another directory.
  mkdirSync(output)
  try {
    mkdirSync(join(output, 'ko'))
    mkdirSync(join(output, 'assets'))
    for (const file of files) {
      const path = join(import.meta.dirname, file)
      if (!lstatSync(path).isFile()) throw Error('Expected a regular file at ' + file)
      copyFileSync(path, join(output, file))
    }
    console.log('Static site · ' + 2 * pages.length + ' pages, ' + assets.length + ' assets')
  } catch (error) {
    rmSync(output, { recursive: true, force: true })
    throw error
  }
}

try {
  exportSite()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
