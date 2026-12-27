// A test observer of the documented NDJSON + HTTP transport. No application
// imports or engine API. Compare delivered frames with HTTP acknowledgements.
import assert from 'node:assert/strict'
export function request(origin, path, raw, headers = {}, signal) {
  return fetch(origin + path, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...headers },
    body: typeof raw === 'string' ? raw : JSON.stringify(raw),
    signal: signal ?? AbortSignal.timeout(8000),
    redirect: 'error',
  })
}
export async function stream(origin, screen = 'shop') {
  const lifetime = new AbortController()
  const response = await request(origin, '/' + screen + '/view/open', {}, {}, lifetime.signal)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'application/x-ndjson')
  assert.match(response.headers.get('cache-control'), /no-store/)
  const reader = response.body.pipeThrough(new TextDecoderStream('utf-8', { fatal: true })).getReader()
  let bytes = '',
    last,
    frames = 0
  async function receive() {
    const timeout = setTimeout(() => lifetime.abort(), 7000)
    try {
      while (!bytes.includes('\n')) {
        const { done, value } = await reader.read()
        assert.equal(done, false, 'unexpected view disconnect')
        bytes += value
      }
      const end = bytes.indexOf('\n')
      const packet = JSON.parse(bytes.slice(0, end))
      bytes = bytes.slice(end + 1)
      frames++
      if (packet.view) last = packet.view
      return packet
    } finally {
      clearTimeout(timeout)
    }
  }
  const { id } = await receive()
  assert.equal(typeof id, 'string')
  const post = (data, headers = {}) =>
    request(origin, '/' + screen + '/view/send', data, { 'x-relay-view': id, ...headers })
  const until = async (predicate) => {
    while (!predicate(last)) {
      const next = await receive()
      if (next.error) throw Error(next.error)
    }
    return last
  }
  return {
    id,
    post,
    receive,
    until,
    read: () => last,
    frames: () => frames,
    async send(action, input = {}) {
      const previous = last.revision
      const response = await post({ action, input, revision: previous })
      const ack = await response.json()
      assert.equal(response.status, 200, JSON.stringify(ack))
      assert.notEqual(ack.revision, previous)
      return until((v) => v.revision === ack.revision && !v.busy)
    },
    close: () => lifetime.abort(),
  }
}
