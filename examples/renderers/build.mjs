import { build } from 'esbuild'
import { copyFileSync, existsSync } from 'node:fs'

if (!existsSync('dist/kkwari/index.mjs')) throw Error('Build the installed meter app first.')

// Bundle the three UIs only. Keep the controller, Worker and its Wasm together.
await build({
  entryPoints: ['app.mjs'],
  outfile: 'dist/app.mjs',
  bundle: true,
  minify: true,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  external: ['./kkwari/index.mjs'],
  define: {
    'process.env.NODE_ENV': '"production"',
    __VUE_OPTIONS_API__: 'false',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
  },
})
for (const file of ['index.html', 'style.css']) copyFileSync(file, 'dist/' + file)
