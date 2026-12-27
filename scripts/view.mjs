// A local fixture only. These switches are never accepted by an HTTP listener.
import { parseArgs } from 'node:util'
import { compile, failure, moduleId } from './compile.mjs'
const start = performance.now()
let pool, owner
try {
  const {
    positionals: [, module, ...extra],
    values,
  } = parseArgs({
    allowPositionals: true,
    options: {
      scope: { type: 'string', default: 'public' },
      grant: { type: 'string', multiple: true, default: [] },
      lang: { type: 'string', default: 'ko' },
      'read-only': { type: 'boolean' },
      mcp: { type: 'boolean' },
      check: { type: 'boolean' },
      json: { type: 'boolean' },
      describe: { type: 'boolean' },
      case: { type: 'string' },
    },
  })
  if (
    extra.length ||
    !module ||
    [values.check, values.describe, values.mcp].filter(Boolean).length > 1 ||
    (values.case && !values.describe)
  )
    failure('INVALID_ARGUMENT')
  moduleId(module)
  const built = compile(module)
  if (values.describe) {
    const { manifest } = await import('../node/cores.mjs')
    const { examples } = await import('../node/view-cases.mjs')
    const { names, load } = await import('../node/scenarios.mjs')
    const policies = examples(module)
    const name = values.case ?? policies[0].row.case
    const path = module + '/' + name
    if (!names().includes(path)) failure('UNKNOWN_CASE')
    const { version, view } = manifest.modules[module]
    const { steps } = load(path)
    const offers = manifest.commands.map(({ action, access, grant, scopes, phases }) => ({
      action,
      access,
      grant: grant ?? 'public',
      scopes,
      phases,
    }))
    console.log(
      JSON.stringify({
        module,
        version,
        edit: 'engine/features/' + module + '/contract.json',
        view,
        offers,
        example: { name, steps: steps.map(({ action, input = {}, reject }) => ({ action, input, reject })) },
        expectations: policies
          .filter(({ row }) => row.case === name)
          .map(({ file, i, row }) => ({ at: file + '[' + i + ']', ...row })),
        check: './kkwari check ' + module + ' --brief',
        compare: './kkwari view ' + module + ' --check',
      }),
    )
  } else if (values.check) {
    const { checkViews } = await import('../node/views.mjs')
    const result = await checkViews(module)
    console.log(JSON.stringify({ ...result, ...built, elapsedMs: Math.round(performance.now() - start) }))
    if (!result.ok) process.exitCode = 1
  } else {
    const { engines, manifest, active } = await import('../node/cores.mjs')
    const { createHost } = await import('../runtime/host.mjs')
    const { fixtures } = await import('../backend/router.mjs')
    const { openController } = await import('../runtime/bind.mjs')
    const { controllerRpc, batch } = await import('../adapters/intents.mjs')
    const { serveStdio } = await import('../adapters/mcp.mjs')
    const { scope, grant: grants, lang } = values
    const fixture = fixtures(scope)
    pool = engines()
    const host = createHost({
      core: pool.create('native'),
      perform: ({ action, input }) => fixture.handle({ action, input }),
    })
    owner = await openController(host, manifest, {
      module,
      scope,
      grants,
      lang,
      profile: { ...active, writes: !values['read-only'] },
    })
    if (values.mcp) await serveStdio(controllerRpc(owner.controller))
    else if (!(await batch(owner.controller))) process.exitCode = 1
  }
} catch (e) {
  console.error(JSON.stringify({ ok: false, error: e.diagnostic ?? { code: e.code ?? 'VIEW_FAILED' } }))
  process.exitCode = 1
} finally {
  await owner?.close()
  pool?.close()
}
