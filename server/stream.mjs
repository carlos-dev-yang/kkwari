export function eventFrames(res) {
  return {
    ready: () => !res.destroyed && !res.writableEnded && res.writableLength <= 1024 * 1024,
    onClose: (stop) => res.once('close', stop),
    start() {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'private, no-store, no-transform',
        'x-accel-buffering': 'no',
      })
      res.flushHeaders()
    },
    write: (packet, id) => res.write('id: ' + id + '\ndata: ' + packet + '\n\n'),
    end(code) {
      if (res.destroyed || res.writableEnded) return
      if (!res.headersSent) return res.writeHead(code === 'UNAVAILABLE' ? 503 : 403).end()
      res.end()
    },
  }
}
