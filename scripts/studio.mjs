// The framework shells are compiled independently from Rust. An edit to a
// renderer needs only this command. Nothing from the lab fixture is bundled.
import { build } from 'esbuild'
import { parse, compileScript } from 'vue/compiler-sfc'
import { copyFileSync, readFileSync, readdirSync, unlinkSync } from 'node:fs'
const vue = {
  name: 'vue-sfc',
  setup(builder) {
    builder.onLoad({ filter: /\.vue$/ }, ({ path }) => {
      const { descriptor, errors } = parse(readFileSync(path, 'utf8'), { filename: path })
      if (errors.length) throw errors[0]
      const { content } = compileScript(descriptor, { id: 'kkwari', inlineTemplate: true })
      return { contents: content, loader: 'js' }
    })
  },
}
const common = {
  bundle: true,
  format: 'esm',
  jsx: 'automatic',
  target: 'es2022',
  plugins: [vue],
  define: {
    'process.env.NODE_ENV': '"production"',
    __VUE_OPTIONS_API__: 'false',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'true',
  },
}
const [, client] = await Promise.all([
  build({
    ...common,
    entryPoints: ['studio/server.mjs'],
    packages: 'external',
    platform: 'node',
    outfile: 'dist/studio/server.mjs',
  }),
  build({
    ...common,
    entryPoints: [
      'studio/app.mjs',
      'studio/react.jsx',
      'studio/vue.mjs',
      'studio/json.mjs',
      'studio/worker.mjs',
    ],
    platform: 'browser',
    metafile: true,
    splitting: true,
    minify: true,
    outdir: 'dist/site/studio-ui',
    outExtension: { '.js': '.mjs' },
    chunkNames: 'shared-[hash]',
  }),
])
// Remove split chunks from earlier runs only after both builds succeed.
for (const file of readdirSync('dist/site/studio-ui')) {
  const path = 'dist/site/studio-ui/' + file
  if (/^shared-[A-Z0-9]+\.mjs$/.test(file) && !Object.hasOwn(client.metafile.outputs, path)) unlinkSync(path)
}
copyFileSync('studio/studio.css', 'dist/site/studio-ui/studio.css')
copyFileSync('web/layers.svg', 'dist/site/studio-ui/layers.svg')
copyFileSync('dist/studio/press.wasm', 'dist/site/studio-ui/engine.wasm')
