// @ts-check
// A panel needs just the query methods. Its parent owns the display lifetime.

const stage = { ordered: '주문 접수', printing: '제작 중', shipped: '발송 완료', cancelled: '취소 완료' }

/**
 * @param {import('../../client/sdk.mjs').AppController<'shop'>['query']} query
 * @param {AbortSignal} signal
 * @param {(lines: string[], remaining: number, next?: string) => void} draw
 */
export async function showOrders(query, signal, draw, cursor = 'first') {
  const page = await query.orderHistory({ cursor }, { signal })
  if (signal.aborted) return
  const lines = page.entries.map((entry) => entry.orderNumber + ' · ' + stage[entry.stage])
  draw(lines, page.remaining, page.nextCursor)
}
