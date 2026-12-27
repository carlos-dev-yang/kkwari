import { startKkwari } from './dist/kkwari/index.mjs'

const paper = document.querySelector('#paper')
const status = document.querySelector('#status')
const available = document.querySelector('#available')
const button = document.querySelector('button')

function failed(code) {
  status.textContent = code === 'INVALID_RESPONSE'
    ? 'The supplier returned inconsistent stock. Check another paper.'
    : 'Could not check stock. Please try again.'
  available.value = ''
}

export const ready = startKkwari()
ready.then(({ controller }) => {
  controller.watch(({ stock }) => {
    const read = stock?.actions.find((item) => item.action === 'inventory.lookup')
    button.disabled = !read
    button.onclick = read
      ? () => controller.send(read, { title: paper.value }).catch((error) => {
          if (controller.getSnapshot().stock) failed(error.code)
        })
      : null
    if (stock?.code) return failed(stock.code)
    const row = stock?.rows[0]
    status.textContent = row?.title ??
      (!stock ? 'Inventory closed.' : stock.busy ? 'Checking…' : 'Choose a paper to check stock.')
    available.value = row ? row.available + ' sheets' : ''
  })
}).catch(() => {
  status.textContent = 'Could not open inventory. Reload the page.'
})
