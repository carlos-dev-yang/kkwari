// Verify a known static deployment, using its trusted local release as the
// expected output. No link crawling, user-agent overrides, sessions or writes.
import { currentRelease } from './release.mjs'
import { fail, originOf } from './core.mjs'
import { extname } from 'node:path'

export async function verifyDeployment(dir, origin) {
  if (!origin) fail('ORIGIN_REQUIRED', '$.origin', 'explicit serving origin')
  origin = originOf(origin)
  const release = currentRelease(dir)
  if (
    origin !== release.origin &&
    !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname)
  )
    fail('WRONG_ORIGIN', '$.origin', 'canonical origin or loopback preview')
  let requests = 0
  const check = (test, path, expected) => {
    if (!test) fail('DEPLOYMENT_MISMATCH', path, expected)
  }
  async function get(path, status, headers = {}, expected) {
    check(
      path.startsWith('/') && !path.startsWith('//') && new URL(origin + path).origin === origin,
      path,
      'same origin',
    )
    requests++
    try {
      const r = await fetch(origin + path, {
        headers,
        redirect: 'manual',
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      })
      try {
        check(r.status === status, path, 'HTTP ' + status)
        if (expected) {
          let offset = 0
          for await (const chunk of r.body) {
            const next = offset + chunk.length
            check(
              next <= expected.length && expected.subarray(offset, next).equals(chunk),
              path,
              'bytes in ' + release.releaseId,
            )
            offset = next
          }
          check(offset === expected.length, path, 'complete release bytes')
        }
        return r.headers
      } finally {
        if (!r.bodyUsed) await r.body?.cancel()
      }
    } catch (e) {
      if (e.diagnostic) throw e
      fail('DEPLOYMENT_UNREACHABLE', path, 'reachable origin with a trusted certificate')
    }
  }
  const types = {
    '.css': 'text/css',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.json': 'application/json',
    '.txt': 'text/plain',
    '.xml': 'application/xml',
    '.md': 'text/markdown',
    '': 'text/html',
  }
  const media = (path) =>
    path.startsWith('/schema/')
      ? 'application/schema+json'
      : path.startsWith('/.well-known/')
        ? 'application/ai-catalog+json'
        : types[extname(path)]
  const mime = (h, type, path) =>
    check(h.get('content-type')?.split(';')[0] === type, path + '#Content-Type', type)
  let pages = 0,
    representations = 0
  for (const [path, bytes] of release.files) {
    const page = release.pages.get(path)
    const type = media(path)
    const url = page && page.format !== 'html' ? path + '?v=' + page.revision : path
    const headers = await get(url, 200, { accept: type }, bytes)
    mime(headers, type, path)
    check(!headers.has('set-cookie'), path + '#Set-Cookie', 'no personalized session')
    if (!page) continue
    representations++
    const canonical = new URL(page.canonical).pathname
    const checkPage = (h) => {
      check(h.get('relay-revision') === page.revision, path + '#Relay-Revision', page.revision)
      check(h.get('content-language') === page.lang, path + '#Content-Language', page.lang)
      check(
        h.get('link')?.includes('<' + page.canonical + '>; rel="canonical"'),
        path + '#Link',
        'canonical',
      )
      check(
        h.get('link')?.includes('<' + release.origin + '/.well-known/ai-catalog.json>; rel="ai-catalog"'),
        path + '#Link',
        'ai-catalog',
      )
      check(
        h
          .get('vary')
          ?.split(',')
          .map((v) => v.trim().toLowerCase())
          .includes('accept'),
        path + '#Vary',
        'Accept',
      )
      const blocked = /\b(?:noindex|none)\b/i.test(h.get('x-robots-tag') ?? '')
      check(
        blocked === (page.format !== 'html'),
        path + '#X-Robots-Tag',
        page.format === 'html' ? 'indexable HTML' : 'noindex',
      )
    }
    checkPage(headers)
    if (page.format === 'html') {
      pages++
      const etag = headers.get('etag')
      check(etag, path + '#ETag', 'conditional GET')
      await get(path, 304, { accept: type, 'if-none-match': etag })
      const defaultHeaders = await get(path, 200, {}, bytes)
      mime(defaultHeaders, type, path)
      checkPage(defaultHeaders)
    } else {
      check(
        headers.get('access-control-allow-origin') === '*',
        path + '#Access-Control-Allow-Origin',
        'public CORS',
      )
      const alternate = await get(canonical, 200, { accept: type }, bytes)
      mime(alternate, type, path)
      checkPage(alternate)
    }
  }
  for (const [path, to] of release.redirects) {
    const h = await get(path, 308)
    check(h.get('location') === to || h.get('location') === origin + to, path + '#Location', to)
  }
  for (const path of release.gone) await get(path, 410)
  return {
    ok: true,
    origin,
    canonicalOrigin: release.origin,
    preview: origin !== release.origin,
    release: release.releaseId,
    pages,
    representations,
    files: release.files.size,
    redirects: release.redirects.size,
    gone: release.gone.size,
    requests,
  }
}
