// Serve exactly the standalone module that can be copied into another UI.
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { mkdirSync, copyFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { root } from '../node/paths.mjs'
export async function streamBundle() {
  const { outputFiles, metafile } = await build({
    absWorkingDir: root,
    entryPoints: ['adapters/kkwari-stream.mjs'],
    write: false,
    platform: 'browser',
    target: 'es2022',
    bundle: true,
    format: 'esm',
    minify: true,
    charset: 'utf8',
    metafile: true,
    legalComments: 'none',
  })
  const allowed =
    /^(?:adapters\/(?:kkwari-stream|browser-stream|worker-stream|stream-codec|realtime)|runtime\/(?:app|controller|stream|operation|host))\.mjs$/
  const forbidden = Object.keys(metafile.inputs).find((path) => !allowed.test(path))
  if (forbidden) throw Error('Unexpected dependency in the standalone UI client ' + forbidden)
  if (
    outputFiles.length !== 1 ||
    Object.values(metafile.outputs).some((file) => file.imports.length)
  )
    throw Error('A UI client must not import a server, a business module or a framework')
  return Buffer.from(outputFiles[0].contents)
}
// The small optional adapters keep their bare peer imports. Applications
// bring their existing renderer and can take just one family of files.
const screenEntries = ['react', 'vue', 'screen/react', 'screen/vue', 'screen/dom']
export const screenFiles = [
  'controller.d.mts',
  ...screenEntries.flatMap((name) => [name + '.mjs', name + '.d.mts']),
]
export async function writeClient(dir = root + 'dist/') {
  mkdirSync(join(dir, 'screen'), { recursive: true })
  for (const path of screenFiles) copyFileSync(root + 'adapters/' + path, join(dir, path))
  const bundle = await streamBundle()
  writeFileSync(join(dir, 'kkwari-stream.mjs'), bundle)
  for (const ext of ['.mjs', '.d.mts'])
    writeFileSync(join(dir, 'relay-stream' + ext), "export * from './kkwari-stream.mjs'\n")
  copyFileSync(root + 'adapters/kkwari-stream.d.mts', join(dir, 'kkwari-stream.d.mts'))
  copyFileSync(root + 'runtime/stream-v2.schema.json', join(dir, 'stream-v2.schema.json'))
  return { bytes: bundle.length, gzip9: gzipSync(bundle, { level: 9 }).length }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(await writeClient()))
