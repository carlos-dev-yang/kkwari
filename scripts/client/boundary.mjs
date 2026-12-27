// Walk from each real entry, including dynamic imports. The esbuild input
// map is often leaf-first, so iterating it would blame a transitive module
// instead of showing the UI author where the first invalid import sits.
const app = [
  /^client\/(?:worker|io|events|duplex|engine|observation|modules|session|query-worker)\.mjs$/,
  /^runtime\/(?:wasm|publisher|session)\.mjs$/,
  /^adapters\/folio-http\.mjs$/,
  /^examples\/gallery\/source\.mjs$/,
  /^kkwari:/,
]
const worker = [
  /^node_modules\/(?:react(?:-dom)?|vue|@vue)\//,
  /^adapters\/(?:react|vue|screen)\b/,
  /\.[jt]sx$/,
  /^client\/(?:entry|browser|monitor|summary|shared|sdk|readers|room-tasks)\b/,
  /^client\/query\.mjs$/,
]
export function checkBoundary(target, inputs, entry = 'client/entry.mjs') {
  const [start, exclude, code] =
    target === 'app'
      ? [entry, app, 'UI_IMPORTS_WORKER']
      : ['client/worker.mjs', worker, 'WORKER_IMPORTS_UI']
  if (!Object.hasOwn(inputs, start)) throw Error('Missing entry ' + start)
  const parent = new Map([[start, null]])
  for (const name of parent.keys()) {
    for (const edge of inputs[name]?.imports ?? []) {
      const to = edge.path
      if (parent.has(to)) continue
      if (exclude.some((pattern) => pattern.test(to))) {
        const chain = [to]
        for (let p = name; p; p = parent.get(p)) chain.unshift(p)
        throw Error(code + ' ' + to + ' (' + chain.join(' -> ') + ')')
      }
      parent.set(to, name)
    }
  }
}
