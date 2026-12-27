// One business instance shared by all views. A refusal leaves the last result readable.
export function create() {
  let last
  function plan(input) {
    const pages = input?.pages
    if (Object.keys(input ?? {}).length !== 1 || !Number.isInteger(pages) || pages < 1 || pages > 48)
      throw Object.assign(new Error('Invalid page count'), { code: 'INVALID_INPUT' })
    const sheets = Math.ceil(pages / 4)
    last = Object.freeze({ sheets, blanks: sheets * 4 - pages })
  }
  return { plan, read: () => last }
}
