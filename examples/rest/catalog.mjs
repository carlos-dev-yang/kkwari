// An existing lookup API. It has no dependency on the client, its workflow,
// or the test fixture. A caller can use it with an ordinary HTTP client.
const paper = new Map([
  ['한지 + A&B / ?#%', [50, 8]],
  ['Vellum', [7, 7]],
  ['Kraft', [5, 6]], // Inconsistent supplier record.
])

export function catalog(req, res, params) {
  function reply(status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
  }
  if (req.method !== 'GET') return reply(405)
  const name = params.get('q')
  if (params.size !== 3 || params.get('limit') !== '1' || params.get('include_held') !== 'true')
    return reply(400)
  const entry = paper.get(name)
  if (!entry) return reply(404)
  const [on_hand, on_hold] = entry
  return reply(200, { item: { name, on_hand, on_hold }, warehouse: 'Seoul' })
}
