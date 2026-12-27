import { startLab } from './server.mjs'
const lab = await startLab({ port: process.argv.includes('--temporary') ? 0 : 4530 })
console.log('한 탭 실험', lab.url + '/')
console.log('첫 표와 세 번째 표는 별도 계정이 보냅니다. 탭을 닫으면 임시 기록을 지웁니다.')
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, lab.close)
