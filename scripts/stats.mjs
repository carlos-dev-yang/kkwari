import { execFileSync } from 'node:child_process'
import { cpus, arch, platform } from 'node:os'

export const ms = () => performance.now()
export const round = (n) => Math.round(n * 1000) / 1000
export function distribution(samples) {
  const sorted = [...samples].sort((a, b) => a - b)
  const at = (q) => round(sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)])
  return { n: sorted.length, p50: at(0.5), p95: at(0.95), min: at(0), max: at(1) }
}
export const machine = () => ({
  platform: platform(),
  arch: arch(),
  cpu: cpus()[0]?.model,
  cores: cpus().length,
  rustc: execFileSync('rustc', ['--version'], { encoding: 'utf8' }).trim(),
  node: process.version,
})
