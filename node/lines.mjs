// Split by byte, not by JS Unicode replacement characters. A bad line
// cannot corrupt the next one. Keep only one bounded unfinished line.
export async function* lines(input, limit = 65536) {
  let carry = []
  let count = 0
  for await (const chunk of input) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    let start = 0
    while (start < bytes.length) {
      const i = bytes.indexOf(10, start)
      const part = bytes.subarray(start, i < 0 ? bytes.length : i)
      count += part.length
      if (count <= limit) carry.push(part)
      if (i < 0) break
      yield count <= limit ? Buffer.concat(carry, count) : null
      carry = []
      count = 0
      start = i + 1
    }
  }
  if (count > 0) yield count <= limit ? Buffer.concat(carry, count) : null
}
