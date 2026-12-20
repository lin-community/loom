import http from 'node:http'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { startDevServer } from '../../scripts/dev-server.mjs'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const projectsRoot = resolve(__dirname, '..', '..', '..')

function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_CORE,
    resolve(projectsRoot, 'arena', '.lin', 'qa', 'package.json'),
    'C:/Users/linxi/AppData/Local/mise/installs/node/26.1.0/node_modules/@playwright/mcp/package.json'
  ].filter(Boolean)

  for (const pkgPath of candidates) {
    if (existsSync(pkgPath)) {
      const req = createRequire(pkgPath)
      try {
        return req('playwright-core')
      } catch {
        // try next
      }
    }
  }
  throw new Error('playwright-core not found; set PLAYWRIGHT_CORE or install playwright-core')
}

function findBrowserExecutable() {
  const paths = [
    process.env.CHROME,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium'
  ].filter(Boolean)
  const found = paths.find((p) => existsSync(p))
  if (!found) throw new Error('No Chrome/Edge executable found; set CHROME env var')
  return found
}

function checkSseEndpoint(baseUrl) {
  return new Promise((resolveCheck, rejectCheck) => {
    const req = http.get(`${baseUrl}/__loom_reload`, (res) => {
      try {
        assert.equal(res.statusCode, 200)
        assert.ok((res.headers['content-type'] || '').includes('text/event-stream'))
      } catch (err) {
        req.destroy()
        rejectCheck(err)
        return
      }
      let buf = ''
      res.on('data', (chunk) => {
        buf += chunk.toString('utf8')
        if (buf.includes('event: connected')) {
          req.destroy()
          resolveCheck(buf.trim())
        }
      })
    })
    req.on('error', (err) => {
      if (err.code === 'ECONNRESET') return
      rejectCheck(err)
    })
    setTimeout(() => {
      req.destroy()
      rejectCheck(new Error('SSE endpoint timed out waiting for connected event'))
    }, 5000)
  })
}

async function run() {
  const distFile = join(__dirname, 'dist', 'showcase.mjs')
  assert.ok(existsSync(distFile), `Missing compiled bundle: ${distFile}`)

  const { chromium } = loadPlaywright()
  const executablePath = findBrowserExecutable()

  // Boot Loom's own zero-dependency dev-server.mjs!
  const devServer = await startDevServer({
    root: projectsRoot,
    port: 0,
    host: '127.0.0.1',
    watch: false
  })

  const browser = await chromium.launch({ executablePath, headless: true })
  const consoleErrors = []
  const pageErrors = []

  try {
    // 1. Verify dev-server.mjs SSE live-reload endpoint
    const sseBanner = await checkSseEndpoint(devServer.url)
    assert.ok(sseBanner.includes('event: connected'))

    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.setDefaultTimeout(8000)
    page.on('pageerror', (err) => pageErrors.push(err.stack || err.message))
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })

    const url = `${devServer.url}/loom/examples/showcase/index.html`
    await page.goto(url, { waitUntil: 'load' })
    await page.evaluate(() => window.__showcaseReady)
    await page.waitForSelector('#showcase-app')

    // Confirm dev-server.mjs injected live-reload snippet
    assert.equal(await page.evaluate(() => Boolean(window.__loomLiveReloadConnected)), true)

    // 2. Phase 3 SSR Hydrate: verify EXACT pre-rendered DOM element reuse (===) and live interactivity!
    const hydrateIdentity = await page.evaluate(() => ({
      widgetSame: document.getElementById('hydrate-widget') === window.__preHydrateWidget,
      countSame: document.getElementById('hydrate-count') === window.__preHydrateCount,
      incSame: document.getElementById('hydrate-inc') === window.__preHydrateInc
    }))
    assert.deepEqual(hydrateIdentity, { widgetSame: true, countSame: true, incSame: true })
    assert.equal(await page.locator('#hydrate-count').textContent(), 'Hydrated: 0')
    await page.click('#hydrate-inc')
    assert.equal(await page.locator('#hydrate-count').textContent(), 'Hydrated: 1')
    assert.equal(
      await page.evaluate(() => document.getElementById('hydrate-count') === window.__preHydrateCount),
      true,
      'Hydrated text update must keep exact same DOM element reference'
    )

    // 3. Phase 2 Context + nested override + Switch(Home)
    assert.equal(await page.locator('#outer-theme').textContent(), 'Outer: light')
    assert.equal(await page.locator('#nested-theme').textContent(), 'Nested: accent')

    await page.click('#theme-toggle')
    assert.equal(await page.locator('#outer-theme').textContent(), 'Outer: dark')
    assert.equal(await page.locator('#nested-theme').textContent(), 'Nested: accent')

    const homeStats = await page.evaluate(() => window.__linBridge.stats())
    assert.equal(homeStats.popStateListeners, 1)
    assert.equal(homeStats.resizeObservers, 1)

    // 4. HistoryRouter navigation -> /portal + document.title + ResizeObserver cleanup
    await page.click('#nav-portal')
    assert.equal(await page.evaluate(() => window.location.pathname), '/portal')
    assert.equal(await page.title(), 'Loom: /portal')
    assert.equal(await page.locator('#panel-home').count(), 0)
    assert.equal(await page.locator('#panel-portal').count(), 1)
    assert.equal(await page.evaluate(() => window.__linBridge.stats().resizeObservers), 0)

    const preModalListeners = await page.evaluate(() => window.__linBridge.stats().listeners)

    // 5. Portal renders directly into document.body and inherits Context ("dark")!
    await page.click('#toggle-modal')
    await page.waitForSelector('#portal-modal')
    const portalParentTag = await page.evaluate(() => {
      const modal = document.getElementById('portal-modal')
      return modal && modal.parentElement === document.body ? 'BODY' : 'OTHER'
    })
    assert.equal(portalParentTag, 'BODY', 'Portal must mount directly under document.body')
    assert.equal(await page.locator('#portal-theme').textContent(), 'Portal theme: dark')

    // Close modal -> removed from document.body & zero listener leak
    await page.click('#close-modal-btn')
    assert.equal(await page.locator('#portal-modal').count(), 0)
    const postModalListeners = await page.evaluate(() => window.__linBridge.stats().listeners)
    assert.equal(postModalListeners, preModalListeners, 'Portal unmount must release all listeners')

    // 6. Switch -> /interop & web.interop.CallJs round-trip
    await page.click('#nav-interop')
    assert.equal(await page.evaluate(() => window.location.pathname), '/interop')
    await page.click('#interop-btn')
    assert.equal(await page.locator('#interop-result').textContent(), 'Hello from JS, Loom!')

    // 7. Phase 3: /form?tab=profile -> Query + InjectScopedStyle + Form validation + Transition
    await page.click('#nav-form')
    assert.equal(await page.title(), 'Loom: /form')
    assert.equal(await page.locator('#query-tab').textContent(), 'Tab: profile')
    assert.equal(
      await page.evaluate(() => Boolean(document.head.querySelector('style[data-loom-style="form-panel-css"]'))),
      true,
      'InjectScopedStyle must inject <style> into document.head'
    )

    // Form validation: empty submit blocked -> error shown -> valid input clears & submits
    await page.click('#form-submit')
    assert.equal(await page.locator('#form-error').textContent(), 'Name must be at least 3 chars')
    assert.equal(await page.locator('#form-status').textContent(), 'idle')
    await page.fill('#form-name', 'Loom')
    assert.equal(await page.locator('#form-error').textContent(), '')
    await page.click('#form-submit')
    assert.equal(await page.locator('#form-status').textContent(), 'submitted: Loom')

    // Transition: enter adds toast-enter, leave switches to toast-leave, unmounts after durationMs
    await page.click('#toggle-toast')
    await page.waitForSelector('#toast-box.toast-enter')
    await page.click('#toggle-toast')
    await page.waitForSelector('#toast-box.toast-leave')
    await page.waitForFunction(() => !document.getElementById('toast-box'))
    assert.equal(await page.evaluate(() => window.__linBridge.stats().timers), 0)

    // 8. Phase 3: Router BeforeEach guard redirects /admin -> /login?from=admin & cleans up scoped <style>!
    await page.click('#nav-admin')
    assert.equal(await page.evaluate(() => window.location.pathname), '/login')
    assert.equal(await page.evaluate(() => window.location.search), '?from=admin')
    assert.equal(await page.title(), 'Loom: /login')
    assert.equal(await page.locator('#login-from').textContent(), 'Redirected from: admin')
    assert.equal(
      await page.evaluate(() => Boolean(document.head.querySelector('style[data-loom-style="form-panel-css"]'))),
      false,
      'InjectScopedStyle must remove <style> from document.head on route exit'
    )

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('\n')}`)
    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join('\n')}`)

    const finalStats = await page.evaluate(() => window.__linBridge.stats())
    console.log(
      JSON.stringify(
        {
          ok: true,
          devServerUrl: devServer.url,
          sseConnected: true,
          hydrateReusedDom: true,
          browser: executablePath,
          preModalListeners,
          postModalListeners,
          popStateListeners: finalStats.popStateListeners,
          resizeObservers: finalStats.resizeObservers,
          timers: finalStats.timers
        },
        null,
        2
      )
    )
  } finally {
    await browser.close()
    await devServer.close()
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
