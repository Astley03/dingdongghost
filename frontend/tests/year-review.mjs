import assert from 'node:assert/strict'
import { chromium, devices, webkit } from 'playwright-core'

const origin = process.env.PWA_TEST_URL ?? 'http://127.0.0.1:8437'
const engine = process.env.PWA_TEST_ENGINE === 'chromium' ? chromium : webkit
const browser = await engine.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined })

try {
  const page = await browser.newPage({ ...devices['iPhone 13'], viewport: { width: 375, height: 812 } })
  const apiRequests = []
  page.on('request', req => {
    if (req.url().includes('/demo/2026/') || req.url().includes('/auth/v1/')) apiRequests.push(req)
  })
  await page.goto(origin)
  await page.getByRole('link', { name: '查看 2026 示範年度回顧' }).click()
  await page.getByText('小晴，年末好呀。').waitFor()
  const width = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
  await width()
  await page.getByRole('button', { name: '開始回顧' }).click()
  assert.match(await page.locator('.review-stats').innerText(), /900 分鐘/)
  await width()
  await page.getByRole('button', { name: '下一頁' }).click()
  assert.match(await page.locator('.review-card').innerText(), /49 天記了心情/)
  await page.getByRole('checkbox', { name: '顯示心情紀錄' }).uncheck()
  assert.equal(await page.locator('.review-bars').count(), 0)
  await width()
  await page.getByRole('button', { name: '下一頁' }).click()
  await page.locator('.demo-photo img').first().scrollIntoViewIfNeeded()
  await page.locator('.demo-photo img').first().evaluate(async img => {
    await img.decode()
    if (img.naturalWidth < 100) throw Error('Demo photo is missing')
  })
  await page.getByRole('checkbox', { name: '顯示日記、照片與完成紀錄' }).uncheck()
  assert.equal(await page.locator('.review-memories').count(), 0)
  await width()
  await page.getByRole('button', { name: '下一頁' }).click()
  await page.getByRole('heading', { name: '2027 年目標' }).waitFor()
  assert.equal(await page.getByRole('progressbar').count(), 5)
  await width()
  await page.getByRole('link', { name: '進入完整生活 Demo' }).click()
  await page.getByRole('button', { name: /期末報告/ }).click()
  await page.getByText(/剩餘 105 分鐘/).waitFor()
  await page.getByRole('button', { name: '行事曆', exact: true }).click()
  await page.getByRole('button', { name: '2026-06-19' }).click()
  await page.getByText('跨日行程：週末校外活動').waitFor()
  await page.getByRole('button', { name: '2026-06-18' }).click()
  await page.getByText('跨日行程：週末校外活動').waitFor()
  await page.getByText('AI 排程 · 期末報告：整理校園交通觀察').waitFor()
  await page.getByRole('button', { name: '日記', exact: true }).click()
  await page.getByRole('button', { name: /^2026-06-21/ }).click()
  await page.getByText('示範照片', { exact: true }).waitFor()
  await page.getByRole('button', { name: '重置展示' }).click()
  await page.getByRole('heading', { name: '待辦', exact: true }).waitFor()
  await page.getByRole('button', { name: /期末報告/ }).waitFor()
  await width()
  assert.ok(apiRequests.length >= 3)
  assert.ok(apiRequests.every(req => req.method() === 'GET' && !req.headers().authorization
    && new URL(req.url()).pathname.startsWith('/demo/2026/')))
  console.log('Annual review and read-only Demo passed in 375px mobile viewport.')
} finally {
  await browser.close()
}
