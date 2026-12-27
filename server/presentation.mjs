import { preference } from './accept.mjs'

export function presentation(headers) {
  const ua = headers['user-agent'] ?? ''
  const html = preference(headers.accept, 'text/html')
  const json = preference(headers.accept, 'application/json')
  if (!json && !html) return null
  if (json > html || (json > 0 && /\b(?:Relay|Kkwari)(?:-Agent|Bot)\b/i.test(ua))) return 'json'
  if (/\b(?:Relay|Kkwari)-React\b/i.test(ua)) return 'react'
  if (/\b(?:(?:Relay|Kkwari)-Vue|Mobile|Android|iPhone)\b/i.test(ua)) return 'vue'
  return 'react'
}
