#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { bindProject } from '../../node/locations.mjs'
import { create, context, failure } from '../../scripts/features.mjs'
import { cargoInputs, compile } from './cargo.mjs'
import { readHost, requireHostExamples } from './host.mjs'
import { headless, requireLocal, serve } from './headless.mjs'
import { readRoutes } from './reads.mjs'
import {
  checkLocation,
  exclusive,
  init,
  project,
  requireFeature,
  requireProject,
  sourceState,
} from './project.mjs'

// The verifier only uses local fixtures. Do not pass the lab's deployment
// credentials to Cargo, a build script, a native process or a module fixture.
for (const prefix of ['KKWARI_', 'RELAY_']) {
  delete process.env[prefix + 'RELEASE']
  delete process.env[prefix + 'PUBLIC_ENDPOINT']
  delete process.env[prefix + 'PUBLIC_TOKEN']
}

const started = performance.now()
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
const usage = `kkwari ${version} • client workflows

Run in the npm project that installed kkwari.
  kkwari init                         Create an empty Cargo application in engine/
  kkwari new <feature> [--api]        Add a local rule or an HTTP read, with examples
  kkwari context <feature> [--case <name>] [--view]
  kkwari check [feature] [--case <name> | --against <directory>] [--brief]
  kkwari build [--against <directory>] [--brief]
  kkwari run <feature>                Public local view, then one JSON line per {} or {revision,action,input}
  kkwari mcp <feature>                Public local MCP stdio server with view_get and view_send

Commands emit JSON. check exercises native Rust without a browser.
build also verifies the Wasm artifact and writes dist/kkwari/index.mjs.
For installation and runtime requirements, read node_modules/kkwari/README.md.`

function argumentsFor(args) {
  const {
    positionals: [cmd, id, ...rest],
    values,
    tokens,
  } = parseArgs({
    args,
    allowPositionals: true,
    tokens: true,
    options: {
      json: { type: 'boolean' },
      brief: { type: 'boolean' },
      api: { type: 'boolean' },
      view: { type: 'boolean' },
      case: { type: 'string' },
      against: { type: 'string' },
    },
  })
  if (
    !['init', 'new', 'context', 'check', 'build', 'run', 'mcp'].includes(cmd) ||
    rest.length ||
    id === '' ||
    tokens.filter((t) => t.kind === 'option').length !== Object.keys(values).length ||
    (['new', 'context', 'run', 'mcp'].includes(cmd) && !id) ||
    (headless(cmd) && (args[0] !== cmd || args.length !== 2)) ||
    (['init', 'build'].includes(cmd) && id !== undefined) ||
    (values.api && cmd !== 'new') ||
    (values.view && cmd !== 'context') ||
    (values.brief && !['check', 'build'].includes(cmd)) ||
    (values.case !== undefined && (!id || !values.case || !['context', 'check'].includes(cmd))) ||
    (values.against !== undefined && (!['check', 'build'].includes(cmd) || !values.against || values.case))
  )
    failure('INVALID_ARGUMENT', { detail: 'Run kkwari --help for the command syntax.' })
  return { cmd, id, values }
}

async function execute({ cmd, id, values }) {
  checkLocation()
  if (cmd === 'init') return init()
  requireProject(cmd === 'new')
  if (id !== undefined && cmd !== 'new') requireFeature(id)
  if (cmd === 'context') return context(id, values.case, values.view, project)
  return exclusive(async () => {
    if (cmd === 'new') return create(id, values.api, project)
    const source = sourceState(id, values.against)
    const nativeStarted = performance.now()
    const inputs = cargoInputs(project, { id, wasm: cmd === 'build' })
    const ensureCurrent = () => {
      inputs.ensureCurrent()
      try {
        if (sourceState(id, values.against).hash === source.hash) return
      } catch {
        // An input was deleted or replaced during verification.
      }
      failure('SOURCE_CHANGED', { detail: 'Re-run the command after saving all changes.' })
    }
    try {
      const native = await compile(project, { id, inputs })
      const timings = { nativeMs: Math.round(performance.now() - nativeStarted), rebuilt: native.rebuilt }
      bindProject(project, native.binary, { quiet: headless(cmd) })
      const { manifest } = await import('../../node/cores.mjs')
      if (Object.keys(manifest.modules).sort().join() !== source.modules.join())
        failure('CATALOGUE_MISMATCH', { expected: source.modules, actual: Object.keys(manifest.modules) })
      // Check the raw manifest before importing any application fixture.
      const host = readHost(source.host, manifest, id)
      // The checker imports service fixtures. A stdio client must never
      // load one, including during verification of a rejected feature.
      if (headless(cmd)) requireLocal(manifest, host, id)
      const reads = readRoutes(source.reads, manifest, host, id)
      const { check } = await import('../../node/checker.mjs')
      const first = await check(id, values.case, undefined, values.against)
      ensureCurrent()
      if (!first.ok) {
        if (headless(cmd)) failure(first.error?.code ?? 'CASE_MISMATCH')
        return { ...first, ...timings }
      }
      if (cmd === 'build' || headless(cmd) || (host && !values.case)) {
        const { examples } = await import('../../node/view-cases.mjs')
        const rows = examples(...source.modules)
        if (host) await requireHostExamples(host, rows)
        if (!id || headless(cmd)) {
          const { requirePublicExamples } = await import('./types.mjs')
          requirePublicExamples(manifest, rows, host)
        }
        ensureCurrent()
      }
      if (headless(cmd)) return
      if (cmd === 'check') return { ...first, ...timings }
      const wasm = await compile(project, { wasm: true, inputs })
      const module = new WebAssembly.Module(wasm.bytes)
      if (WebAssembly.Module.imports(module).length) failure('UNEXPECTED_WASM_IMPORT')
      const verified = await check(undefined, undefined, module, values.against)
      ensureCurrent()
      timings.wasmMs = wasm.buildMs
      if (!verified.ok) return { ...verified, ...timings }
      const { publish } = await import('./web.mjs')
      const files = await publish(project, manifest, wasm.bytes, ensureCurrent, host, reads)
      return { ...verified, ...timings, ...files }
    } catch (error) {
      ensureCurrent()
      throw error
    }
  })
}

function result(report, cmd, brief) {
  if (cmd !== 'context') report.elapsedMs = Math.round(performance.now() - started)
  if (!report.ok) {
    const failed = report.reports?.find((r) => !r.ok)
    if (failed) {
      const reason = failed.diff ?? failed.error ?? failed.mismatches?.[0]?.diff
      report.error = { code: 'CASE_MISMATCH', file: failed.file, ...reason }
      if (failed.reproArgs) report.reproArgs = failed.reproArgs
      if (failed.repro) report.repro = failed.repro
    }
    if (!report.error?.code) report.error = { ...report.error, code: 'VERIFICATION_FAILED' }
    if (report.error.code === 'VIEW_MISMATCH') {
      const match = /^engine\/features\/([a-z][a-z0-9]{0,31})\/views\.json$/.exec(report.error.file)
      const name = report.error.case
      if (match && /^[a-zA-Z0-9_-]{1,64}$/.test(name))
        report.error.repro =
          './node_modules/.bin/kkwari context ' +
          match[1] +
          ' --view --case' +
          (name.startsWith('-') ? '=' : ' ') +
          name
    }
    process.exitCode = 1
  }
  if (brief) delete report.reports
  console.log(JSON.stringify(report))
}

const args = process.argv.slice(2)
if (!args.length || (args.length === 1 && ['help', '--help', '-h'].includes(args[0]))) console.log(usage)
else if (args.length === 1 && ['--version', '-v'].includes(args[0])) console.log(version)
else if (headless(args[0])) {
  // Only compilation and verification require exclusive project access.
  await serve(args[0], version, () => execute(argumentsFor(args)))
} else {
  try {
    const command = argumentsFor(args)
    result(await execute(command), command.cmd, command.values.brief)
  } catch (e) {
    const error = e.diagnostic ?? { code: e.code ?? 'FAILED', detail: e.message?.slice(0, 600) }
    result({ ok: false, cases: 0, runs: 0, effects: 0, error }, args[0], false)
  }
}
