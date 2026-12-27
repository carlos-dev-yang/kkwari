// Create only a local presentation bundle. Keep it separate from source release tooling.
import { handout } from './check-brand.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const root = fileURLToPath(new URL('../../', import.meta.url))
const out = join(root, 'dist/open-source')
const html = 'kkwari-proposal.html'
const pdf = 'kkwari-proposal.pdf'
const archive = 'kkwari-introduction.zip'

async function printHandout(folder) {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ offline: true, javaScriptEnabled: false })
    const requests = []
    page.on('request', (r) => requests.push(r.url()))
    const url = pathToFileURL(join(folder, html)).href
    await page.goto(url)
    await page.evaluate(() => document.fonts.ready)
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ media: 'screen', colorScheme })
      for (const scale of [1, 2]) {
        const font = await page.evaluate((factor) => {
          document.documentElement.style.fontSize = factor * 100 + '%'
          return parseFloat(getComputedStyle(document.body).fontSize)
        }, scale)
        assert.equal(font, 16 * scale, 'Body text must follow the browser font preference')
        for (const width of [320, 390, 640, 768, 1280]) {
          await page.setViewportSize({ width, height: 844 })
          const issues = await page.evaluate(() => {
            const split = (el) => {
              const range = document.createRange()
              range.selectNodeContents(el)
              const y = [...range.getClientRects()].map((r) => r.top)
              return Math.max(...y) - Math.min(...y) > parseFloat(getComputedStyle(el).fontSize) / 2
            }
            return [...document.querySelectorAll('body, article, article *')]
              // Narrow tables repeat the visually hidden header next to each value.
              .filter((el) => !(el.matches('thead') && getComputedStyle(el).clipPath !== 'none'))
              .filter((el) => el.scrollWidth > el.clientWidth + 1 ||
                (el.matches('td, dd') && split(el)))
              .map((el) => el.tagName + ' ' + el.closest('article')?.lang + ' ' + el.textContent.slice(0, 20))
          })
          assert.deepEqual(issues, [], 'Overflow or wrapped result at ' + width + 'px, ' + scale + '×, ' + colorScheme)
        }
      }
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = '' })
    for (const lang of ['en', 'ko']) {
      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
      await page.locator('article#' + lang + ':focus').waitFor({ timeout: 2500 })
      assert.equal(page.url(), url + '#' + lang)
    }
    await page.emulateMedia({ media: 'print', colorScheme: 'light' })
    await page.evaluate(() => {
      for (const sheet of document.querySelectorAll('article')) {
        const rect = (element) => element.getBoundingClientRect()
        if (getComputedStyle(sheet).outlineStyle !== 'none') throw Error('Unexpected focus ring in print')
        const footer = rect(sheet.querySelector('footer'))
        const last = rect(sheet.querySelector('.note'))
        if (rect(sheet).bottom - footer.bottom < 32 || footer.top - last.bottom < 8 ||
            sheet.scrollWidth > sheet.clientWidth || sheet.scrollHeight > sheet.clientHeight)
          throw Error('Check the print margins on the ' + sheet.lang + ' page')
      }
    })
    const bytes = await page.pdf({ path: join(folder, pdf), format: 'A4', preferCSSPageSize: true,
      printBackground: true, tagged: true })
    assert.equal(bytes.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length, 2, 'Expected two A4 pages')
    assert.deepEqual(requests, [url], 'The file must render without any other resources')
  } finally {
    await browser.close()
  }
}

async function checksum(path, name) {
  return createHash('sha256').update(await readFile(path)).digest('hex') + '  ' + name + '\n'
}

await mkdir(out, { recursive: true })
const stage = await mkdtemp(join(out, '.presentation-'))
try {
  for (const [name, source] of Object.entries(handout)) await writeFile(join(stage, name), source)
  await printHandout(stage)
  const members = [...Object.keys(handout), pdf]
  const hashes = await Promise.all(members.map((name) => checksum(join(stage, name), name)))
  await writeFile(join(stage, 'SHA256SUMS'), hashes.join(''))
  const zip = (...args) => execFileSync('python3', ['-m', 'zipfile', ...args], { cwd: stage })
  zip('-c', archive, ...members, 'SHA256SUMS')
  zip('-e', archive, 'extracted')
  for (const name of [...members, 'SHA256SUMS']) {
    const original = await readFile(join(stage, name))
    assert(original.equals(await readFile(join(stage, 'extracted', name))), 'Invalid ZIP member ' + name)
  }
  await writeFile(join(stage, archive + '.sha256'), await checksum(join(stage, archive), archive))
  for (const file of [html, pdf, archive, archive + '.sha256']) {
    await rename(join(stage, file), join(out, file))
    console.log(join(out, file))
  }
} finally {
  await rm(stage, { recursive: true, force: true })
}
