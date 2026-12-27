import { pair } from './pair.mjs'
if (process.argv.length > 3 || (process.argv.length === 3 && process.argv[2] !== '--live'))
  throw Error('Usage: node docs/renderer/serve.mjs [--live]')
const live = process.argv[2] === '--live'
const run = await pair({ interactive: true, live })
for (const [label, sites] of [
  ['일반', run.original],
  ['React · Vue 교체', run.alternate],
]) {
  for (const [actor, url] of Object.entries(sites))
    console.log(label, actor, url + '/shop', url + '/live', url + '/feed')
}
console.log(live ? '공유 저장소에 보관합니다.' : '종료할 때 임시 저장소를 삭제합니다.', run.file)
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, run.close)
await run.done
await run.close()
