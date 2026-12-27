// A machine-only HTTP client. Give the server raw form values and let Rust
// validate them. No DOM, pricing rules, role selection or persistence.
import { remoteSession } from '../runtime/remote.mjs'
import { pathToFileURL } from 'node:url'

export async function quote(origin, copies, inks) {
  const response = await fetch(new URL('/studio', origin), {
    headers: { 'user-agent': 'Kkwari-Agent/1', accept: 'application/json' },
    redirect: 'error',
  })
  if (!response.ok) throw Error('HTTP ' + response.status)
  const boot = await response.json()
  if (boot.send !== '/studio/send' || boot.close !== '/studio/close') throw Error('Unexpected endpoints')
  const url = (path) => new URL(path, origin)
  const trace = [...boot.trace]
  const session = await remoteSession({ ...boot, send: url(boot.send), close: url(boot.close) }, (row) =>
    trace.push(row),
  )
  try {
    const { phase, actions, estimate, code } = await session.dispatchForm('press.estimate', [
      ['copies', copies],
      ['inks', inks],
    ])
    return { phase, actions, estimate, code, trace }
  } finally {
    await session.close()
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [copies = '201', inks = '2'] = process.argv.slice(2)
  try {
    console.log(
      JSON.stringify(await quote('http://127.0.0.1:' + (process.env.PORT ?? 4173), copies, inks), null, 2),
    )
  } catch (error) {
    console.error(JSON.stringify({ error: error.code ?? error.message, diagnostic: error.diagnostic }))
    process.exitCode = 1
  }
}
