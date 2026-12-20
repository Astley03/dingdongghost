import assert from 'node:assert/strict'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, webkit } from 'playwright-core'

const browser = process.env.PWA_TEST_ENGINE === 'webkit'
  ? await webkit.launch()
  : await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
const id = '10000000-0000-4000-8000-000000000001'
const user = { id, email: 'calendar-test@example.invalid', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} }
const jwt = [
  JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
  JSON.stringify({ sub: id, exp: Math.floor(Date.now() / 1000) + 86400 }),
  'fixture',
].map(part => Buffer.from(part).toString('base64url')).join('.')
const dated = {
  id: '20000000-0000-4000-8000-000000000001', owner_id: id, title: '跨午夜待辦', description: '原始待辦內容',
  status: 'planned', priority: 'normal', due_at: '2026-12-13T16:15:00Z', estimated_minutes: null, remaining_minutes: null,
}
const undated = { ...dated, id: '20000000-0000-4000-8000-000000000002', title: '沒有期限的待辦', due_at: null }
let tasks = [dated, undated]
const event = {
  id: '30000000-0000-4000-8000-000000000001', owner_id: id, title: '固定行程', description: '', status: 'planned',
  start_at: '2026-12-14T01:00:00Z', end_at: '2026-12-14T02:00:00Z',
}
const preferences = {
  assistant_name: 'DingDong', theme: 'cream', personality: 'gentle', timezone: 'Asia/Taipei', routine_json: {}, onboarded: true,
}
const mutations = []
let failNext = false

try {
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, timezoneId: 'America/Los_Angeles',
  })
  await page.clock.setFixedTime(new Date('2026-12-14T02:00:00Z'))
  const appUrl = 'http://localhost:5174'
  const build = resolve(process.env.CALENDAR_TEST_BUILD ?? fileURLToPath(new URL('../dist', import.meta.url)))
  await page.route(appUrl + '/**', async route => {
    const pathname = new URL(route.request().url()).pathname
    const file = resolve(build, '.' + (pathname === '/' ? '/index.html' : pathname))
    if (!file.startsWith(build + sep)) return route.abort()
    return route.fulfill({ path: file })
  })
  await page.route('**/auth/v1/**', async route => {
    if (new URL(route.request().url()).pathname.endsWith('/token')) {
      return route.fulfill({ json: { access_token: jwt, refresh_token: 'fixture', expires_in: 86400, token_type: 'bearer', user } })
    }
    return route.fulfill({ json: { user } })
  })
  await page.route('http://localhost:8000/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() !== 'GET') {
      mutations.push([request.method(), path])
      assert.equal(path, '/tasks/' + dated.id)
      if (failNext) {
        failNext = false
        return route.fulfill({ status: 503, json: { error: { message: '測試：儲存失敗' } } })
      }
      if (request.method() === 'PUT') {
        const updated = { ...tasks.find(task => task.id === dated.id), ...request.postDataJSON() }
        tasks = tasks.map(task => task.id === dated.id ? updated : task)
        return route.fulfill({ json: updated })
      }
      assert.equal(request.method(), 'DELETE')
      tasks = tasks.filter(task => task.id !== dated.id)
      return route.fulfill({ status: 204 })
    }
    const fixtures = { '/me/profile': { id, friend_code: 'DG-0123456789' }, '/me/preferences': preferences, '/tasks': tasks, '/events': [event] }
    return route.fulfill({ json: fixtures[path] ?? [] })
  })

  await page.goto(appUrl)
  await page.getByLabel('電子郵件').fill(user.email)
  await page.getByLabel('密碼').fill('fixture-only-password')
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await page.getByRole('heading',{ name:'今日待辦' }).waitFor()
  assert.equal(await page.getByRole('heading',{ name:'今日行程' }).count(),1)
  assert.equal(await page.getByRole('heading',{ name:'今日安排' }).count(),0)
  const mini = page.getByRole('region',{name:'本月迷你月曆'})
  await mini.getByRole('button',{name:'2026-12-14，有事項',exact:true}).click()
  await mini.getByRole('heading',{name:'12 月 14 日的事項'}).waitFor()
  await mini.getByRole('button',{name:/固定行程/}).waitFor()
  await mini.getByRole('button',{name:'開啟完整行事曆'}).click()

  const marker = (date, status = (date === '2026-12-14' ? '逾期未完成' : '已規劃')) =>
    page.getByRole('button', { name: date + ' 待辦：跨午夜待辦，' + status, exact: true })
  const fixed = page.getByRole('button', { name: '2026-12-14，1 項行程，1 項待辦', exact: true })
  await fixed.waitFor()
  assert.equal(await marker('2026-12-13').count(), 0)
  assert.equal(await page.getByRole('button', { name: /沒有期限的待辦/ }).count(), 0)
  assert.notEqual(await fixed.evaluate(node => getComputedStyle(node).backgroundColor),
    await marker('2026-12-14').evaluate(node => getComputedStyle(node).backgroundColor))

  await marker('2026-12-14').click()
  assert.equal(await page.getByLabel('截止時間').inputValue(), '2026-12-14T00:15')
  assert.equal(await page.getByLabel('備註').inputValue(), '原始待辦內容')
  await page.getByLabel('截止時間').fill('2026-12-15T01:15')
  failNext = true
  await page.getByRole('button', { name: '儲存待辦' }).click()
  await page.getByRole('alert').filter({ hasText: '測試：儲存失敗' }).waitFor()
  await marker('2026-12-14').waitFor()
  assert.equal(await marker('2026-12-15').count(), 0)
  await page.getByRole('button', { name: '儲存待辦' }).click()
  await marker('2026-12-15').waitFor()
  assert.equal(await marker('2026-12-14').count(), 0)
  assert.equal(tasks[0].due_at, '2026-12-14T17:15:00.000Z')

  await page.getByRole('button', { name: '週', exact: true }).click()
  assert.equal(await page.locator('.calendar-day').count(), 7)
  await marker('2026-12-15').click()
  await page.getByRole('button', { name: '關閉編輯' }).click()
  await page.getByRole('button', { name: '標為完成' }).click()
  await marker('2026-12-15', '已完成').waitFor()
  assert.equal(tasks[0].status, 'completed')
  await page.getByRole('button', { name: '月', exact: true }).click()
  await marker('2026-12-15', '已完成').waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)

  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: '刪除待辦' }).click()
  await marker('2026-12-15', '已完成').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '2026-12-14，1 項行程，0 項待辦', exact: true }).click()
  await page.getByRole('heading', { name: '固定行程' }).waitFor()
  await page.getByRole('button',{name:'新增行程',exact:true}).click()
  assert.equal(await page.getByLabel('標題',{exact:true}).evaluate(input => input === document.activeElement),true)
  await page.getByRole('button',{name:'關閉編輯',exact:true}).click()
  await page.evaluate(() => window.scrollTo(0,0))
  await page.getByRole('button',{name:'新增行程',exact:true}).click()
  const title = page.getByLabel('標題',{exact:true})
  await title.fill('保留未儲存的行程')
  await page.evaluate(() => { document.activeElement?.blur();window.scrollTo(0,0) })
  await page.getByRole('button',{name:'新增行程',exact:true}).click()
  assert.equal(await title.inputValue(),'保留未儲存的行程')
  assert.equal(await title.evaluate(input => {
    const bounds = input.getBoundingClientRect()
    return input === document.activeElement && bounds.top >= 0 && bounds.bottom < innerHeight
  }),true)
  assert.deepEqual(tasks, [undated])
  assert.deepEqual(mutations.map(([method]) => method), ['PUT', 'PUT', 'PUT', 'DELETE'])
  console.log('Calendar integration passed: zones, month/week, shared editor, reschedule, rejected save, completion, deletion, and event isolation')
} finally {
  await browser.close()
}
