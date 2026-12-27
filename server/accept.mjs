// Closed set of representations. The matcher can only pick a renderer,
// never a role, service, import path or action. An explicit exclusion wins.
export function preference(accept, type) {
  let priority = -1,
    weight = 0
  for (const range of (accept || '*/*').toLowerCase().split(',')) {
    const [name, ...params] = range.split(';').map((s) => s.trim())
    const rank = name === type ? 2 : name === type.split('/')[0] + '/*' ? 1 : name === '*/*' ? 0 : -1
    if (rank < 0 || rank < priority) continue
    const q =
      params
        .find((s) => /^q\s*=/.test(s))
        ?.split('=')[1]
        ?.trim() ?? '1'
    const value = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(q) ? Number(q) : 0
    weight = rank === priority ? Math.max(weight, value) : value
    priority = rank
  }
  return weight
}

export function representation(accept, types) {
  let selected = null,
    best = 0
  for (const type of types) {
    const q = preference(accept, type)
    if (q > best) {
      selected = type
      best = q
    }
  }
  return selected
}

// An absent encoding preference is served as identity. Explicit exclusions
// take priority over a wildcard. Identity remains the fallback unless excluded.
export function encoding(header, choices) {
  if (!header) return 'identity'
  const weights = new Map()
  for (const token of header.toLowerCase().split(',')) {
    const [name, ...parts] = token
      .trim()
      .split(';')
      .map((x) => x.trim())
    const q =
      parts
        .find((x) => /^q\s*=/.test(x))
        ?.split('=')[1]
        ?.trim() ?? '1'
    const weight = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(q) ? Number(q) : 0
    weights.set(name, weight)
  }
  let high = 0,
    selected = null
  for (const name of choices) {
    const weight = weights.get(name) ?? (name === 'identity' ? 0 : weights.get('*')) ?? 0
    if (weight > high) {
      selected = name
      high = weight
    }
  }
  if (selected) return selected
  return (weights.get('identity') ?? weights.get('*')) === 0 ? null : 'identity'
}
