import http from 'node:http'
import { createRequire } from 'node:module'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
// Serve D:\Lin\projects so both /loom/examples/todomvc/ and /web/bridge/lin-web.mjs resolve cleanly.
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

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8'
}

function startStaticServer(rootDir) {
  return new Promise((resolveServer, rejectServer) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0]
      const rel = normalize(decodeURIComponent(urlPath)).replace(/^([/\\])+/, '')
      const fullPath = resolve(rootDir, rel)
      if (!fullPath.startsWith(rootDir)) {
        res.writeHead(403)
        res.end('Forbidden')
        return
      }
      if (!existsSync(fullPath) || statSync(fullPath).isDirectory()) {
        res.writeHead(404)
        res.end(`Not Found: ${urlPath}`)
        return
      }
      const ext = extname(fullPath).toLowerCase()
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
      res.end(readFileSync(fullPath))
    })
    server.on('error', rejectServer)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolveServer({ server, port: addr.port })
    })
  })
}

async function run() {
  const distFile = join(__dirname, 'dist', 'todomvc.mjs')
  assert.ok(existsSync(distFile), `Missing compiled bundle: ${distFile}`)

  const { chromium } = loadPlaywright()
  const executablePath = findBrowserExecutable()
  const { server, port } = await startStaticServer(projectsRoot)
  const browser = await chromium.launch({ executablePath, headless: true })

  const consoleErrors = []
  const pageErrors = []

  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.setDefaultTimeout(8000)
    page.on('pageerror', (err) => pageErrors.push(err.stack || err.message))
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })

    const url = `http://127.0.0.1:${port}/loom/examples/todomvc/index.html`
    await page.goto(url, { waitUntil: 'load' })
    await page.evaluate(() => window.__todomvcReady)
    await page.waitForSelector('#todomvc-app')

    // 1. Initial empty state
    assert.equal(await page.locator('#empty-state').textContent(), 'No todos yet. Add one above!')
    assert.equal(await page.locator('#todo-list').count(), 0)
    assert.equal(await page.locator('#clear-completed').count(), 0)
    assert.equal(await page.locator('#stat-total').textContent(), 'Total: 0')
    assert.equal(await page.locator('#stat-active').textContent(), 'Active: 0')
    assert.equal(await page.locator('#stat-completed').textContent(), 'Completed: 0')

    const baseStats = await page.evaluate(() => window.__linBridge.stats())
    assert.equal(baseStats.hashListeners, 1, 'HashRouter should register exactly 1 hashchange listener')

    // 2. Add 3 todos (1 via Enter, 2 via Add button)
    await page.fill('#new-todo', 'Buy milk')
    await page.press('#new-todo', 'Enter')
    assert.equal(await page.inputValue('#new-todo'), '', 'ModelValue should clear input after Enter')

    await page.fill('#new-todo', 'Write Loom')
    await page.click('#add-btn')
    assert.equal(await page.inputValue('#new-todo'), '')

    await page.fill('#new-todo', 'Ship E2E')
    await page.click('#add-btn')
    assert.equal(await page.inputValue('#new-todo'), '')

    assert.equal(await page.locator('#empty-state').count(), 0)
    assert.equal(await page.locator('#todo-list > li').count(), 3)
    assert.equal(await page.locator('#stat-total').textContent(), 'Total: 3')
    assert.equal(await page.locator('#stat-active').textContent(), 'Active: 3')
    assert.equal(await page.locator('#stat-completed').textContent(), 'Completed: 0')
    assert.equal(await page.locator('#todo-count').textContent(), '3 items left')

    // Tag real DOM <li> objects in browser memory to strictly prove DOM Element identity reuse!
    await page.evaluate(() => {
      for (const id of ['1', '2', '3']) {
        const el = document.getElementById(`todo-${id}`)
        if (!el) throw new Error(`Missing #todo-${id}`)
        el.__e2eIdentity = `dom-li-${id}`
      }
    })

    // 3. Toggle #todo-2 completed
    await page.click('#todo-2 .toggle')
    assert.ok(await page.locator('#todo-2').evaluate((el) => el.classList.contains('completed')))
    assert.equal(await page.locator('#stat-active').textContent(), 'Active: 2')
    assert.equal(await page.locator('#stat-completed').textContent(), 'Completed: 1')
    assert.equal(await page.locator('#clear-completed').textContent(), 'Clear completed (1)')

    // Assert exact same DOM objects after toggle
    const idsAfterToggle = await page.evaluate(() =>
      ['1', '2', '3'].map((id) => document.getElementById(`todo-${id}`)?.__e2eIdentity)
    )
    assert.deepEqual(idsAfterToggle, ['dom-li-1', 'dom-li-2', 'dom-li-3'])

    // 4. Inline edit #todo-1 (dblclick -> input -> Enter)
    const listenersBeforeEdit = await page.evaluate(() => window.__linBridge.stats().listeners)
    await page.dblclick('#todo-1 .todo-label')
    await page.waitForSelector('#todo-1 .edit-input')
    await page.fill('#todo-1 .edit-input', 'Buy oat milk')
    await page.press('#todo-1 .edit-input', 'Enter')
    assert.equal(await page.locator('#todo-1 .todo-label').textContent(), 'Buy oat milk')
    assert.equal(await page.locator('#todo-1 .edit-input').count(), 0)
    assert.equal(
      await page.evaluate(() => document.getElementById('todo-1')?.__e2eIdentity),
      'dom-li-1',
      'Inline edit must preserve #todo-1 DOM element identity'
    )
    const listenersAfterEdit = await page.evaluate(() => window.__linBridge.stats().listeners)
    assert.equal(listenersAfterEdit, listenersBeforeEdit, 'Edit ShowWhen must clean up listeners')

    // 5. Reverse/Sort order -> order flips AND every DOM <li> keeps its exact identity!
    await page.click('#sort-toggle')
    assert.equal(await page.locator('#sort-toggle').textContent(), 'Order: Desc')
    const descIdentities = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#todo-list > li')).map((el) => ({
        id: el.id,
        identity: el.__e2eIdentity
      }))
    )
    assert.deepEqual(descIdentities, [
      { id: 'todo-3', identity: 'dom-li-3' },
      { id: 'todo-2', identity: 'dom-li-2' },
      { id: 'todo-1', identity: 'dom-li-1' }
    ])

    await page.click('#sort-toggle')
    assert.equal(await page.locator('#sort-toggle').textContent(), 'Order: Asc')

    // 6. Hash route filtering (#/active, #/completed, #/all)
    await page.click('#filter-active')
    assert.equal(await page.locator('#stat-filter').textContent(), 'Filter: active')
    assert.equal(await page.evaluate(() => window.location.hash), '#/active')
    const activeIdentities = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#todo-list > li')).map((el) => ({
        id: el.id,
        identity: el.__e2eIdentity
      }))
    )
    assert.deepEqual(activeIdentities, [
      { id: 'todo-1', identity: 'dom-li-1' },
      { id: 'todo-3', identity: 'dom-li-3' }
    ])

    await page.click('#filter-completed')
    assert.equal(await page.locator('#stat-filter').textContent(), 'Filter: completed')
    assert.equal(await page.locator('#todo-list > li').count(), 1)
    assert.equal(await page.locator('#todo-list > li').first().getAttribute('data-id'), '2')

    await page.click('#filter-all')
    assert.equal(await page.locator('#stat-filter').textContent(), 'Filter: all')
    assert.equal(await page.locator('#todo-list > li').count(), 3)

    // 7. Delete #todo-3, clear completed (#todo-2), delete #todo-1 -> zero listener leaks!
    const listenersWith3 = await page.evaluate(() => window.__linBridge.stats().listeners)
    await page.click('#todo-3 .destroy')
    assert.equal(await page.locator('#todo-list > li').count(), 2)
    const listenersWith2 = await page.evaluate(() => window.__linBridge.stats().listeners)
    assert.ok(listenersWith2 < listenersWith3, 'Deleting item must release DOM event listeners')

    await page.click('#clear-completed')
    assert.equal(await page.locator('#todo-list > li').count(), 1)
    assert.equal(await page.locator('#clear-completed').count(), 0)
    const listenersWith1 = await page.evaluate(() => window.__linBridge.stats().listeners)
    assert.ok(listenersWith1 < listenersWith2, 'Clear completed must release item & button listeners')

    await page.click('#todo-1 .destroy')
    assert.equal(await page.locator('#empty-state').count(), 1)
    assert.equal(await page.locator('#todo-list').count(), 0)
    const finalStats = await page.evaluate(() => window.__linBridge.stats())
    assert.equal(
      finalStats.listeners,
      baseStats.listeners,
      `Expected listener count to return to baseline (${baseStats.listeners}), got ${finalStats.listeners}`
    )
    assert.equal(finalStats.hashListeners, baseStats.hashListeners)

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('\n')}`)
    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join('\n')}`)

    console.log(
      JSON.stringify(
        {
          ok: true,
          browser: executablePath,
          baseListeners: baseStats.listeners,
          peakListenersWith3: listenersWith3,
          finalListeners: finalStats.listeners,
          hashListeners: finalStats.hashListeners
        },
        null,
        2
      )
    )
  } finally {
    await browser.close()
    server.close()
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
