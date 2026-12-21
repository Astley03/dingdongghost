import assert from 'node:assert/strict'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, webkit } from 'playwright-core'

const browser = process.env.PWA_TEST_ENGINE === 'webkit'
  ? await webkit.launch()
  : await chromium.launch({ executablePath:process.env.CHROMIUM_EXECUTABLE })
const appUrl = 'http://localhost:5174'
const build = resolve(process.env.CALENDAR_TEST_BUILD ?? fileURLToPath(new URL('../dist',import.meta.url)))
const owner = '10100000-0000-4000-8000-000000000001'
const user = { id:owner,email:'life-test@example.invalid',aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{} }
const token = ['{"alg":"HS256"}',JSON.stringify({sub:owner,exp:Math.floor(Date.now()/1000)+86400}),'fixture']
  .map(part => Buffer.from(part).toString('base64url')).join('.')
const prefs = { assistant_name:'DingDong',theme:'cream',personality:'gentle',timezone:'Asia/Taipei',routine_json:{},onboarded:true }
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5VQAAAAASUVORK5CYII=','base64')
const task = { id:'20100000-0000-4000-8000-000000000001',owner_id:owner,title:'交報告',description:'',
  status:'planned',priority:'normal',due_at:'2026-12-20T06:00:00Z',estimated_minutes:null,remaining_minutes:null }
const journal = new Map()
const uploaded = new Set()
const created = new Map()
const attempts = []
let resetRequested = false

try {
  const page = await browser.newPage({viewport:{width:375,height:812},isMobile:true,hasTouch:true})
  await page.clock.setFixedTime(new Date('2026-12-20T04:00:00Z'))
  await page.route(appUrl+'/**',route => {
    const path = new URL(route.request().url()).pathname
    const file = resolve(build,'.'+(path === '/' ? '/index.html' : path))
    return file.startsWith(build+sep) ? route.fulfill({path:file}) : route.abort()
  })
  await page.route('**/auth/v1/**',route => {
    const request = route.request()
    if (new URL(request.url()).pathname.endsWith('/recover')) {
      resetRequested = request.postDataJSON().email === user.email
      return route.fulfill({json:{}})
    }
    return route.fulfill({json:{access_token:token,refresh_token:'fixture',expires_in:86400,token_type:'bearer',user}})
  })
  await page.route('**/storage/v1/object/**',route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() === 'POST') {
      uploaded.add(path)
      return route.fulfill({json:{Key:path}})
    }
    return route.fulfill({contentType:'image/png',body:png})
  })
  await page.route('http://localhost:8000/**',route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() === 'POST' && path === '/tasks') {
      const body = request.postDataJSON()
      attempts.push(body.id)
      if (!created.has(body.id)) created.set(body.id,{...body,owner_id:owner})
      if (attempts.length === 1) return route.abort('failed')
      return route.fulfill({status:201,json:created.get(body.id)})
    }
    if (request.method() === 'PUT' && path === '/tasks/'+task.id) {
      Object.assign(task,request.postDataJSON())
      return route.fulfill({json:task})
    }
    if (request.method() === 'PUT' && path.startsWith('/journal/')) {
      const entry = {id:path,entry_date:path.split('/').at(-1),...request.postDataJSON()}
      journal.set(entry.entry_date,entry)
      return route.fulfill({json:entry})
    }
    if (path === '/journal-draft') return route.fulfill({json:{text:'今天整理了桌面，覺得很舒服。'}})
    if (path === '/year-review/2026') return route.fulfill({json:{
      year:2026,display_name:'測試使用者',stats:{
        completed_tasks:0,cancelled_tasks:0,postponements:0,created_events:0,
        work_blocks:0,completed_blocks:0,worked_minutes:0,
      },mood:{journal_days:0,mood_days:0,changes:0,distribution:{joyful:0,good:0,neutral:0,low:0,tired:0},
        most_recorded:[],timeline:[]},memories:[],goals:[],
      narration:{source:'fallback',effort:'今年還沒有足夠的努力紀錄。',mood:'今年沒有可統計的心情紀錄。'},
    }})
    if (path === '/year-review/2026/narration') return route.fulfill({status:503,json:{error:{code:'model_busy',message:'稍後重試'}}})
    const data = {'/me/profile':{id:owner,friend_code:'DG-TESTTEST01',display_name:'測試使用者'},
      '/me/preferences':prefs,'/tasks':[task,...created.values()],'/journal':[...journal.values()],
      '/reminder-settings':{kinds:[],lead_minutes:10,daily_at:'20:00',weekly_at:'19:00',journal_at:'21:30',weekly_day:0},
      '/push/config':{public_key:''}}
    return route.fulfill({json:data[path] ?? []})
  })
  await page.goto(appUrl)
  await page.getByRole('button',{name:'忘記密碼',exact:true}).click()
  await page.getByLabel('電子郵件').fill(user.email)
  await page.getByRole('button',{name:'寄送重設連結'}).click()
  await page.getByText('如果這個電子郵件有帳號，你會收到重設密碼連結。').waitFor()
  assert.equal(resetRequested,true)
  await page.getByRole('button',{name:'返回登入'}).click()
  await page.getByLabel('電子郵件').fill(user.email)
  await page.getByLabel('密碼').fill('fixture-only')
  await page.getByRole('button',{name:'登入',exact:true}).click()
  await page.getByRole('heading',{name:'嗨，測試使用者！'}).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth),true)
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight<=innerHeight+2),true)
  await page.getByRole('checkbox',{name:'完成 交報告'}).click()
  await page.waitForFunction(() => document.querySelector('[aria-label="完成 交報告"]')?.checked)
  assert.equal(task.status,'completed')
  await page.getByRole('button',{name:'新增待辦',exact:true}).click()
  await page.getByLabel('標題').fill('測試報告')
  await page.getByLabel('截止時間',{exact:true}).fill('2026-12-20T01:00')
  await page.getByRole('button',{name:'儲存待辦'}).click()
  await page.getByRole('alert').filter({hasText:'尚未確認是否儲存'}).waitFor()
  assert.equal(await page.getByLabel('標題').inputValue(),'測試報告')
  await page.getByRole('button',{name:'儲存待辦'}).click()
  await page.getByRole('heading',{name:'測試報告',exact:true}).waitFor()
  await page.getByText(/逾期未完成.*截止/).waitFor()
  assert.equal(attempts.length,2)
  assert.equal(attempts[0],attempts[1])
  assert.equal(created.size,1)
  await page.getByRole('navigation').getByRole('button',{name:'日記'}).click()
  await page.getByRole('button',{name:'不錯',exact:true}).click()
  await page.getByRole('button',{name:'儲存日記'}).click()
  await page.getByText('日記已儲存。').waitFor()
  assert.equal(journal.get('2026-12-20').mood,'good')
  await page.getByRole('button',{name:'2026-12-20，不錯',exact:true}).waitFor()
  assert.equal(await page.getByLabel('日記日期').evaluate(input =>
    input.getBoundingClientRect().right <= input.closest('label').getBoundingClientRect().right),true)
  await page.getByLabel('日記日期').fill('2026-12-19')
  await page.getByText('加一點文字或照片（選填）',{exact:true}).click()
  await page.getByLabel('日記原文').fill('今天整理了桌面。')
  page.once('dialog',dialog => dialog.accept())
  await page.getByRole('button',{name:'請助理整理原文'}).click()
  await page.getByRole('button',{name:'採用整理版'}).click()
  await page.getByLabel('照片（最多 8 張）').setInputFiles([
    {name:'one.png',mimeType:'image/png',buffer:png},{name:'two.png',mimeType:'image/png',buffer:png},
  ])
  await page.getByRole('button',{name:'儲存日記'}).click()
  await page.getByText('日記已儲存。').waitFor()
  assert.equal(uploaded.size,2)
  assert.equal(journal.get('2026-12-19').original_text,'今天整理了桌面。')
  assert.equal(journal.get('2026-12-19').final_text,'今天整理了桌面，覺得很舒服。')
  assert.equal(journal.get('2026-12-19').photo_paths.length,2)
  await page.getByRole('navigation').getByRole('button',{name:'我的'}).click()
  for (const pair of [['wake','sleep'],['quiet_start','quiet_end'],['daily','journal'],['weekly_day','weekly']]) {
    const [first,second] = await Promise.all(pair.map(name => page.locator(
      `input[type="time"][name="${name}"], select[name="${name}"]`).boundingBox()))
    assert.equal(Math.round(first.y),Math.round(second.y),pair.join(' / ')+' top alignment')
    assert.equal(Math.round(first.height),Math.round(second.height),pair.join(' / ')+' equal height')
    assert.equal(second.x + second.width <= 375,true)
  }
  await page.getByRole('button',{name:'我的年度回顧',exact:true}).click()
  await page.getByText('測試使用者，年末好呀。').waitFor()
  await page.getByRole('button',{name:'開始回顧',exact:true}).click()
  await page.getByText('今年還沒有足夠的努力紀錄。').waitFor()
  await page.getByRole('button',{name:'用 AI 編排小鬼旁白'}).click()
  await page.getByText('目前使用內建旁白。').waitFor()
  await page.getByRole('button',{name:'下一頁',exact:true}).click()
  await page.getByText('今年沒有可統計的心情紀錄。').waitFor()
  await page.getByRole('button',{name:'關閉回顧'}).click()
  await page.clock.setFixedTime(new Date('2026-12-29T04:00:00Z'))
  await page.getByRole('navigation').getByRole('button',{name:'行事曆'}).click()
  await page.getByRole('navigation').getByRole('button',{name:'首頁'}).click()
  await page.getByRole('heading',{name:'準備好看看你的年度生活回顧了嗎？'}).waitFor()
  await page.getByRole('button',{name:'稍後查看',exact:true}).click()
  await page.getByRole('navigation').getByRole('button',{name:'日記'}).click()
  assert.equal(await page.getByRole('heading',{name:'準備好看看你的年度生活回顧了嗎？'}).count(),0)
  console.log('Mobile home and journal passed: compact layout, saved task completion, mood-only, backfill, draft preservation and two photo uploads.')
  console.log('Personal year review passed: empty year, unavailable AI fallback, and seasonal invite dismissal.')
} finally {
  await browser.close()
}
