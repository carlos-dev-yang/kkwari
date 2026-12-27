// Preserve the failing navigation even when a wedged page cannot be closed.
// A failed run closes the entire disposable browser without waiting for the
// per-page inspector. Always attempt to stop the independent Go fixture.
export async function finishNavigation(result, browser, context, app) {
  const write = () => console.log(JSON.stringify(result, null, 2))
  if (!result.ok) write()
  const errors = []
  async function release(target, stage) {
    try {
      await target?.close()
    } catch (error) {
      errors.push(stage)
      console.error(stage, error.message.split('\n')[0])
    }
  }
  if (result.ok) await release(context, 'context.close')
  await Promise.all([release(browser, 'browser.close'), release(app, 'app.close')])
  if (result.ok) {
    if (errors.length) Object.assign(result, { ok: false, cleanup: errors })
    write()
  }
  if (!result.ok) process.exitCode = 1
}
