import assert from 'node:assert/strict'

// Exercise only the embedded file. No requests to a running server.
export async function probeFilm(page, shot) {
  const player = page.locator('#player')
  const clip = page.locator('#clip')
  await player.locator('summary').click()
  await page.waitForFunction(() => document.querySelector('#clip').readyState >= 1, null, { timeout: 10000 })
  const meta = await clip.evaluate((v) => {
    v.textTracks[0].mode = 'hidden'
    return [v.videoWidth, v.videoHeight, v.duration, v.paused]
  })
  assert.deepEqual(meta.slice(0, 2), [1920, 1080])
  assert.ok(Math.abs(meta[2] - 51) < 0.3 && meta[3])
  await page.waitForFunction(() => document.querySelector('#clip').textTracks[0].cues?.length === 15)
  await clip.evaluate((v) => v.play())
  await page.waitForFunction(() => document.querySelector('#clip').currentTime > 0.15)
  await clip.evaluate((v) => v.pause())
  const jump = async (name, contains) => {
    await player.getByRole('button', { name, exact: true }).click()
    await page.waitForFunction(
      (text) => {
        const v = document.querySelector('#clip')
        return (
          v.paused &&
          !v.seeking &&
          v.readyState >= 2 &&
          document.querySelector('#videoCaption').textContent.includes(text)
        )
      },
      contains,
      { timeout: 9500 },
    )
    assert.equal(await player.locator('[aria-current=true]').textContent(), name)
    await page.mouse.move(0, 0)
    return clip.screenshot({ timeout: 8000 })
  }
  const placed = await jump('주문 확정', '52,000원')
  const cancel = await jump('정지 중 취소', '아직 1건')
  assert.ok(!placed.equals(cancel))
  await player.evaluate((n) => n.scrollIntoView({ block: 'center' }))
  if (shot) await shot('film')
  const resumed = await jump('차트 재개', '0원')
  assert.ok(!cancel.equals(resumed))
  await jump('Vue 표', 'Vue')
  await jump('처음', '연결')
  await clip.evaluate((v) => v.play())
  await player.locator('summary').click()
  await page.waitForFunction(() => document.querySelector('#clip').paused)
  await page.evaluate(() => scrollTo(0, 0))
}
