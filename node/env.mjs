// Migrate only settings owned by this project. Never combine an endpoint
// from one namespace with a token from another, even if one value is empty.
const settings = [
  'ANDROID',
  'BROWSERS',
  'BUILD_MODE',
  'BUILD_SAMPLES',
  'CLIENT_KIT',
  'DEMO_DB',
  'DEV_DIR',
  'DISPATCHES',
  'DOC_EDITS',
  'EDITS',
  'EMULATOR',
  'FOCUS_ONLY',
  'GALLERY_DB',
  'GALLERY_PORT',
  'IOS',
  'ONLY',
  'PACKAGE',
  'PLAYWRIGHT_CHROMIUM',
  'PLAYWRIGHT_FIREFOX',
  'PLAYWRIGHT_WEBKIT',
  'PUBLIC_SAMPLES',
  'PYTHON',
  'RELEASE',
  'RELEASE_SAMPLES',
  'REPEATS',
  'REVIEW_FILM',
  'SAMPLES',
  'SCREENSHOTS',
  'SIZES',
  'STUDIO_SCOPE',
  'STUDIO_SCREENSHOTS',
  'TOOLS',
  'TRACE_AVD',
  'WK_HELPER',
]

export function configure(env) {
  const pairs = []
  for (const prefix of ['KKWARI_', 'RELAY_']) {
    const endpoint = env[prefix + 'PUBLIC_ENDPOINT']
    const key = env[prefix + 'PUBLIC_TOKEN']
    delete env[prefix + 'PUBLIC_ENDPOINT']
    delete env[prefix + 'PUBLIC_TOKEN']
    if (endpoint !== undefined || key !== undefined) pairs.push({ endpoint, key })
  }
  for (const name of settings) {
    const old = 'RELAY_' + name
    const current = 'KKWARI_' + name
    if (env[old] === undefined) continue
    if (env[current] !== undefined && env[old] !== env[current]) {
      const code = 'ENV_CONFLICT'
      throw Object.assign(new Error(code + ' ' + current), { code })
    }
    env[current] = env[old]
    delete env[old]
  }
  // All builds and isolated probes ignore deployment settings. Only the
  // explicit publication command may retrieve a complete connection.
  return () => {
    if (pairs.length === 0) return {}
    if (pairs.length !== 1 || !pairs[0].endpoint?.trim() || !pairs[0].key?.trim()) {
      const code = 'PUBLIC_CONNECTION_REQUIRED'
      throw Object.assign(new Error(code), { code })
    }
    return pairs[0]
  }
}

export const publicationCredentials = configure(process.env)
