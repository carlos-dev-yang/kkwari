// Catch even a short-lived false alarm announced to an assistive technology.
// A check after awaiting the click misses an alert inserted and removed in between.
export async function observeReview(page) {
  const watch = await page.evaluateHandle(() => {
    const alerts = []
    const selector = '.review-change'
    const observe = (entries) => {
      for (const entry of entries)
        for (const el of entry.addedNodes) {
          if (el.nodeType !== 1) continue
          const warning = el.matches(selector) ? el : el.querySelector(selector)
          if (warning) alerts.push(warning.textContent)
        }
    }
    const observer = new MutationObserver(observe)
    observer.observe(document.getElementById('app'), { subtree: true, childList: true })
    return () => {
      observe(observer.takeRecords())
      observer.disconnect()
      return alerts
    }
  })
  return async () => {
    try {
      return await watch.evaluate((read) => read())
    } finally {
      await watch.dispose()
    }
  }
}
