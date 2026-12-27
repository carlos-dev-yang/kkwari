// Two independent checkouts, each with npm ci. Run from relay-live-v1 and
// pass the directory of relay-controller-v1. Only disposable SQLite files.
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
if (!process.argv[2]) throw Error('Pass the directory of relay-controller-v1')
const script = `
import {compile} from './scripts/compile.mjs'
compile(undefined,performance.now(),{publication:true})
const {demo}=await import('./examples/readers/demo.mjs')
const {launch}=await import('./scripts/browser.mjs')
const site=await demo()
const b=await launch('chromium')
try{
 const p=await b.newPage({viewport:{width:1360,height:940}})
 await p.goto(site.urls.pricing)
 await p.getByLabel('새 단가 (원)').fill('1100')
 const timeline=await p.evaluateHandle(()=>{
  const field=document.querySelector('#actions input[name=unitKrw]')
  const rows=[]
  const collect=()=>{
   const item={inputs:[...document.querySelectorAll('#actions input')].map(e=>e.value),
    same:field===document.querySelector('#actions input[name=unitKrw]'),
    displayed:[...document.querySelectorAll('#react dd')].map(e=>e.innerText)}
   if(JSON.stringify(rows.at(-1))!==JSON.stringify(item))rows.push(item)
  }
  new MutationObserver(collect).observe(document.querySelector('.facts'),{childList:true,characterData:true,attributes:true,subtree:true})
  collect()
  return rows
 })
 await p.getByRole('button',{name:'단가 변경',exact:true}).click()
 await p.getByText('1,100원',{exact:true}).first().waitFor()
 const events=await timeline.jsonValue()
 const edit=await p.getByRole('button',{name:'단가 변경',exact:true}).isEnabled({timeout:250}).catch(()=>false)
 const requests=site.calls.pricing.map(r=>r.action)
 console.log(JSON.stringify({events,edit,requests}))
}finally{await b.close();await site.close()}
`
function run(cwd) {
  return JSON.parse(
    execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd,
      encoding: 'utf8',
      timeout: 140000,
    }),
  )
}
const before = run(resolve(process.argv[2])),
  after = run(process.cwd())
for (const item of [before, after]) {
  assert.deepEqual(item.requests, ['rates.read', 'rates.change'])
  assert.deepEqual(item.events[0].inputs, ['b', '1100'])
  assert.deepEqual(item.events[0].displayed, ['b', '1,000원'])
  assert.deepEqual(item.events.at(-1).displayed, ['b', '1,100원'])
}
assert.equal(before.edit, false)
assert.ok(before.events.some((e) => e.inputs.length === 0))
assert.ok(before.events.some((e) => e.displayed.length === 0))
assert.equal(after.edit, true)
for (const event of after.events) {
  assert.equal(event.same, true)
  assert.deepEqual(event.inputs, ['b', '1100'])
  assert.equal(event.displayed[0], 'b')
  assert.ok(['1,000원', '1,100원'].includes(event.displayed[1]))
}
console.log(JSON.stringify({ ok: true, before, after }, null, 2))
