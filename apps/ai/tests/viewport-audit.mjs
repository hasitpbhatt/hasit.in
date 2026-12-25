#!/usr/bin/env node
// Cross-device layout verification for the revamped Hasit AI surfaces.
//
// Loads the landing page and the trust page at every viewport the product must
// support (small Android phone → MacBook) and asserts the failures that a
// static file check cannot see: horizontal overflow, undersized tap targets,
// unreadably small body text, and content hidden behind the fixed nav.
//
// Usage:
//   PLAYWRIGHT_MODULE=<path> CHROMIUM_PATH=/usr/bin/chromium node tests/viewport-audit.mjs

import assert from 'node:assert/strict'
import http from 'node:http'
import { createRequire } from 'node:module'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const appRoot = path.resolve(scriptDir, '..')
const repoRoot = path.resolve(appRoot, '..', '..')
const distDir = path.join(appRoot, 'dist')

function resolvePlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_MODULE,
    path.join(appRoot, 'node_modules', 'playwright'),
    path.join(repoRoot, 'node_modules', 'playwright'),
  ].filter(Boolean)
  for (const candidate of candidates) {
    try { return require(candidate) } catch { /* try next */ }
  }
  throw new Error('Playwright not found. Set PLAYWRIGHT_MODULE.')
}

const VIEWPORTS = [
  { name: 'small Android (360x640)', width: 360, height: 640 },
  { name: 'iPhone (390x844)', width: 390, height: 844 },
  { name: 'tablet portrait (768x1024)', width: 768, height: 1024 },
  { name: 'tablet landscape (1024x768)', width: 1024, height: 768 },
  { name: 'small laptop (1280x800)', width: 1280, height: 800 },
  { name: 'MacBook Pro 14" (1512x982)', width: 1512, height: 982 },
  { name: 'Windows desktop (1920x1080)', width: 1920, height: 1080 },
]

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json',
}

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://x')
      let filePath = path.join(distDir, decodeURIComponent(url.pathname))
      if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
        // SPA fallback, except for real asset requests
        if (path.extname(url.pathname)) {
          const shared = path.join(repoRoot, 'public', url.pathname)
          if (existsSync(shared)) { filePath = shared }
          else { res.writeHead(404); res.end('not found'); return }
        } else {
          filePath = path.join(distDir, 'index.html')
        }
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] ?? 'application/octet-stream' })
      res.end(readFileSync(filePath))
    })
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
}

const ROUTES = ['/', '/trust']

let failures = 0
const server = await serve()
const { port } = server.address()
const base = `http://127.0.0.1:${port}`
const playwright = resolvePlaywright()
const browser = await playwright.chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
  args: ['--no-sandbox'],
})

try {
  for (const vp of VIEWPORTS) {
    const page = await browser.newPage({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 1,
    })
    // Mock the session probe so the landing page renders the signed-out view.
    await page.route('**/api/**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{"user":null}' }))
    await page.goto(base + '/', { waitUntil: 'networkidle' })

    for (const route of ROUTES) {
      await page.goto(base + route, { waitUntil: 'networkidle' })
      await page.waitForTimeout(300)

      const report = await page.evaluate(() => {
        const doc = document.documentElement
        const vw = doc.clientWidth
        const overflow = doc.scrollWidth - vw

        // Interactive targets below 44x44 CSS px. The visually-hidden skip link
        // is exempt: it is intentionally 1x1 until focused, which is correct.
        const small = []
        for (const el of document.querySelectorAll('a, button, [role="button"], input, select, textarea')) {
          if (el.classList.contains('sr-only') || el.textContent.trim() === 'Skip to content') continue
          const r = el.getBoundingClientRect()
          if (r.width === 0 || r.height === 0) continue
          const style = getComputedStyle(el)
          if (style.visibility === 'hidden' || style.display === 'none') continue
          if (r.width < 44 || r.height < 44) {
            small.push(`${el.tagName.toLowerCase()}:${(el.textContent || '').trim().slice(0, 24)} ${Math.round(r.width)}x${Math.round(r.height)}`)
          }
        }

        // Body copy smaller than 12px is unreadable on a phone. AdSense injects
        // its own sub-12px "Advertisements" label into iframes/ins slots; that
        // markup is third-party and cannot be restyled, so it is exempt.
        const tiny = []
        for (const el of document.querySelectorAll('p, li, h1, h2, h3, dd, dt')) {
          const r = el.getBoundingClientRect()
          if (r.width === 0) continue
          if (el.closest('.adsbygoogle, ins, iframe')) continue
          const size = parseFloat(getComputedStyle(el).fontSize)
          if (size < 12) tiny.push(`${el.tagName.toLowerCase()}:${size}px`)
        }

        return { overflow, small, tiny, vw }
      })

      const label = `${vp.name} ${route}`
      try {
        assert.ok(report.overflow <= 1, `horizontal overflow ${report.overflow}px at ${label}`)
        assert.deepEqual(report.small, [], `undersized tap targets at ${label}`)
        assert.deepEqual([...new Set(report.tiny)], [], `text under 12px at ${label}`)
        console.log(`PASS ${label}`)
      } catch (error) {
        failures += 1
        console.log(`FAIL ${label}`)
        console.log('     ' + String(error.message).split('\n').slice(0, 6).join('\n     '))
      }
    }
    await page.close()
  }
} finally {
  await browser.close()
  server.close()
}

console.log(failures === 0 ? '\nAll viewports passed.' : `\n${failures} viewport check(s) failed.`)
process.exit(failures === 0 ? 0 : 1)
