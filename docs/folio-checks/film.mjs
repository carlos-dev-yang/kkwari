import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')

export function embedFilm(directory, pins) {
  const read = (ext) => {
    const bytes = readFileSync(join(directory, 'Folio-live.' + ext))
    assert.equal(sha(bytes), pins[ext], 'The inspected film and subtitles must match')
    return bytes
  }
  const movie = read('webm')
  const subtitles = read('vtt')
  const time = (s) => s.split(':').reduce((t, n) => 60 * t + Number(n), 0)
  const parts = subtitles
    .toString('utf8')
    .trim()
    .split(/\r?\n\r?\n/)
  assert.equal(parts.shift(), 'WEBVTT')
  const steps = parts.map((part, i) => {
    const [number, range, title, note] = part.split(/\r?\n/)
    const [at, until] = range.split(' --> ').map(time)
    assert.equal(+number, i + 1)
    assert.ok(title && note && at >= 0 && until > at)
    return { at, until, title, note }
  })
  assert.equal(steps.length, 15)
  for (const [i, step] of steps.entries()) assert.equal(step.at, steps[i - 1]?.until ?? 0)
  assert.match(steps[4].title, /52,000원/)
  assert.match(steps[9].title, /취소/)
  assert.match(steps[10].title, /재개/)
  assert.match(steps[13].title, /Vue/)
  return { steps, video: movie.toString('base64'), track: subtitles.toString('base64') }
}
