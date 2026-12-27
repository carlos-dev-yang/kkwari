import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { writeClient } from '../../scripts/stream-client.mjs'
import { channel } from '../../runtime/controller.mjs'
import { pathToFileURL } from 'node:url'

test('optional screens are portable copies with only their selected framework as a peer', async (t) => {
  const target = mkdtempSync(join(tmpdir(), 'independent-ui-'))
  t.after(() => rmSync(target, { force: true, recursive: true }))
  await writeClient(target)
  for (const [name, peers] of Object.entries({
    react: ['react', 'react-dom/client'],
    vue: ['vue'],
    dom: [],
  })) {
    const file = 'screen/' + name + '.mjs'
    for (const base of name === 'dom' ? ['screen/dom'] : ['screen/' + name, name])
      for (const ext of ['.mjs', '.d.mts'])
        assert.deepEqual(readFileSync(join(target, base + ext)), readFileSync('adapters/' + base + ext))
    const result = await build({
      absWorkingDir: target,
      entryPoints: [file],
      external: peers,
      format: 'esm',
      metafile: true,
      write: false,
      bundle: true,
      platform: 'browser',
    })
    const dependencies = Object.keys(result.metafile.inputs)
    assert.deepEqual(dependencies.sort(), (name === 'dom' ? [file] : [file, name + '.mjs']).sort())
    const imports = Object.values(result.metafile.outputs)[0].imports.map((x) => x.path)
    assert.deepEqual([...new Set(imports)].sort(), peers)
    assert.doesNotMatch(
      result.outputFiles[0].text,
      /WebSocket|EventSource|gallery[.]|market[.]|fetch\(|openStream|setInterval\(/,
    )
  }
  const { domScreen } = await import(pathToFileURL(join(target, 'screen/dom.mjs')))
  const painted = [],
    common = []
  const offer = { action: 'accept' }
  const frame = (revision) => ({
    protocol: 'relay.view/1',
    lang: 'en',
    rows: [{ revision }],
    revision,
    actions: [offer],
    busy: false,
  })
  const instance = channel(frame('a'), async (msg) => {
    assert.equal(msg.action, 'accept')
    const next = frame('b')
    instance.commit(next)
    return next
  })
  const node = {}
  const mount = domScreen((element, send) => (v) => {
    element.submit = () => send(v.actions[0])
    painted.push(v)
  })
  const off = mount({ main: node, controller: instance.controller, present: (v) => common.push(v) })
  const result = await node.submit()
  assert.equal(result.revision, 'b')
  assert.equal(instance.observers(), 1)
  off()
  assert.equal(instance.observers(), 0)
  instance.update(frame('c'))
  assert.deepEqual(
    painted.map((v) => v.revision),
    ['a', 'b'],
  )
  assert.equal(common.length, 2)
  assert.ok(common.every((v, i) => v === painted[i]))
  const detach = mount({ main: node, controller: instance.controller })
  assert.equal(painted.at(-1).revision, 'c')
  detach()
})
