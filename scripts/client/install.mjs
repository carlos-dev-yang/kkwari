import fs from 'node:fs'

// Staging and current live under dist. Renaming staging into the serving
// path commits the candidate. Cleanup can no longer reverse that decision.
export function installBuild(staging, current) {
  const prior = staging + '-prior'
  const replacing = fs.existsSync(current)
  if (replacing) fs.renameSync(current, prior)
  try {
    fs.renameSync(staging, current)
  } catch (error) {
    if (replacing) {
      try {
        fs.renameSync(prior, current)
      } catch (rollback) {
        throw new AggregateError([error, rollback], 'Previous client remains at ' + prior)
      }
    }
    throw error
  }
  if (replacing) return discardBuild(prior)
}

export function discardBuild(path) {
  try {
    fs.rmSync(path, { recursive: true, force: true, maxRetries: 3 })
  } catch (error) {
    return { path, code: error.code, message: error.message }
  }
}
