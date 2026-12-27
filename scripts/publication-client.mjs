// Only the enhanced form needs client JS. Production serves checked bytes
// from the build, with neither an esbuild dependency nor a request-time build.
import { build } from 'esbuild'
import { root } from '../node/paths.mjs'
export async function formBundle() {
  const { outputFiles, metafile } = await build({
    absWorkingDir: root,
    entryPoints: ['publication/render/current.mjs'],
    write: false,
    platform: 'browser',
    target: 'es2022',
    bundle: true,
    format: 'esm',
    minify: true,
    charset: 'utf8',
    metafile: true,
  })
  const allowed = new Set(
    ['current', 'format', 'receive'].map((name) => 'publication/render/' + name + '.mjs'),
  )
  for (const name of [
    'publication/values.mjs',
    'publication/wire.mjs',
    'publication/document-v1.schema.json',
  ])
    allowed.add(name)
  if (outputFiles.length !== 1 || Object.keys(metafile.inputs).some((name) => !allowed.has(name)))
    throw Error('Unexpected dependency in the public form')
  return Buffer.from(outputFiles[0].contents)
}
