import assert from 'node:assert/strict'
import { chromium, devices, webkit } from 'playwright-core'

const baseUrl = process.env.PWA_TEST_URL ?? 'http://127.0.0.1:8417'
const useWebKit = process.env.PWA_TEST_ENGINE === 'webkit'
const browser = useWebKit
  ? await webkit.launch()
  : await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE })

try {
  const context = await browser.newContext({
    ...devices['iPhone 13'],
    viewport: { width: 375, height: 812 },
    deviceScaleFactor: 3,
    hasTouch: true,
    isMobile: true,
  })
  const page = await context.newPage()
  await page.goto(baseUrl)
  await page.getByRole('heading', { name: '登入', exact: true }).waitFor()
  await page.getByText('把貼心鬼加到主畫面').waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)

  const manifestResponse = await context.request.get(new URL('/manifest.webmanifest', baseUrl).href)
  assert.equal(manifestResponse.status(), 200)
  const manifest = await manifestResponse.json()
  assert.equal(manifest.start_url, '/')
  assert.equal(manifest.scope, '/')
  assert.equal(manifest.display, 'standalone')
  for (const icon of manifest.icons) {
    const dimensions = await page.evaluate(async src => {
      const img = new Image()
      img.src = src
      await img.decode()
      return `${img.naturalWidth}x${img.naturalHeight}`
    }, icon.src)
    assert.equal(dimensions, icon.sizes)
  }
  await page.waitForFunction(() => navigator.serviceWorker.controller?.scriptURL.endsWith('/sw.js'))

  const privateApi = await context.request.get(new URL('/tasks', baseUrl).href)
  assert.equal(privateApi.status(), 401)
  assert.equal(privateApi.headers()['cache-control'], 'no-store')
  const cached = await page.evaluate(async () => {
    const entries = await (await caches.open('dingdongghost-offline-v1')).keys()
    return entries.map(entry => new URL(entry.url).pathname).sort()
  })
  assert.deepEqual(cached, ['/ghost.svg', '/offline.html'])

  await context.setOffline(true)
  await page.getByText('目前離線。重新連線後請確認資料是否已儲存。').waitFor()
  await page.reload()
  await page.getByRole('heading', { name: '目前離線', exact: true }).waitFor()
  await context.setOffline(false)
  await page.getByRole('link', { name: '重新連線' }).click()
  await page.getByRole('heading', { name: '登入', exact: true }).waitFor()
  console.log('PWA manifest, mobile layout, service worker, privacy and offline recovery passed.')
} finally {
  await browser.close()
}
