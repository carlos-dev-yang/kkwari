// No visible browser is required to start the demo. Folio uses fresh loopback
// ports and a temporary database. Closing this process discards the demo data.
import { site } from '../../tests/client/support.mjs'
import { prepare, requireBuild } from './stage.mjs'

requireBuild()
const app = await site({ prepare })
try {
  console.log('kkwari · 장바구니 요약 / Cart summary')
  console.log(app.origins.seoyun + '/room')
  console.log('Open the store from the summary. Press Ctrl+C here to stop and discard the local data.')
  await new Promise(resolve => {
    process.once('SIGINT', resolve)
    process.once('SIGTERM', resolve)
  })
} finally {
  await app.close()
}
