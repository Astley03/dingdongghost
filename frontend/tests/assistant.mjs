import assert from 'node:assert/strict'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, headless: true })
const appUrl = 'http://localhost:5174'
const build = resolve(process.env.CALENDAR_TEST_BUILD ?? fileURLToPath(new URL('../dist', import.meta.url)))
const owner = '10000000-0000-4000-8000-000000000001'
const taskId = '20000000-0000-4000-8000-000000000001'
const user = { id: owner, email: 'assistant-test@example.invalid', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} }
const token = ['{"alg":"HS256"}',JSON.stringify({ sub:owner, exp:Math.floor(Date.now()/1000)+86400 }),'fixture']
  .map(part => Buffer.from(part).toString('base64url')).join('.')
const task = { id:taskId, owner_id:owner, title:'報告', description:'原待辦描述', status:'planned', priority:'normal',
  due_at:'2026-12-19T15:00:00Z', estimated_minutes:60, remaining_minutes:60 }
const block = { id:'slot', task_id:taskId, status:'planned', start_at:'2026-12-14T02:00:00Z', end_at:'2026-12-14T03:00:00Z' }
const prefs = { assistant_name:'小鈴', theme:'lavender', personality:'gentle', timezone:'Asia/Taipei', routine_json:{}, onboarded:true }
let turns = []
let blocks = []
let failedRequest
const decisions = []

try {
  const page = await browser.newPage({ viewport:{ width:375,height:812 },isMobile:true,hasTouch:true })
  await page.clock.setFixedTime(new Date('2026-12-14T00:00:00Z'))
  await page.route(appUrl + '/**',async route => {
    const pathname = new URL(route.request().url()).pathname
    const file = resolve(build,'.'+(pathname==='/'?'/index.html':pathname))
    if (!file.startsWith(build+sep)) return route.abort()
    return route.fulfill({path:file})
  })
  await page.route('**/auth/v1/**',route => route.fulfill({json:{
    access_token:token,refresh_token:'fixture',expires_in:86400,token_type:'bearer',user,
  }}))
  await page.route('http://localhost:8000/**',route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path==='/assistant/turns' && request.method()==='POST') {
      const body = request.postDataJSON()
      if (!failedRequest) {
        failedRequest = body.id
        return route.fulfill({status:502,json:{error:{message:'測試：模型暫時無法完成'}}})
      }
      if (!turns.length) assert.equal(body.id,failedRequest)
      const turn = {...body,reply:'**請確認建議**\n\n- 週一準備報告\n\n<img src="https://example.invalid/tracker" alt="test tracker">',state:'pending',tools:[{tool:'draft_plan',summary:'已產生預覽'}],
        proposal:{kind:'plan',preview:{title:'報告',minutes:60,blocks:[block]}}}
      turns = [turn,...turns]
      return route.fulfill({json:turn})
    }
    if (path.startsWith('/assistant/turns/') && request.method()==='PUT') {
      const id = path.split('/').at(-1)
      const {confirm} = request.postDataJSON()
      decisions.push(confirm)
      if (confirm) blocks = [block]
      turns = turns.map(turn => turn.id===id ? {...turn,state:confirm?'applied':'cancelled',outcome:{block_ids:confirm?[block.id]:[]}} : turn)
      return route.fulfill({json:turns.find(turn => turn.id===id)})
    }
    const data = {'/assistant/turns':turns,'/work-blocks':blocks,'/tasks':[task],'/me/preferences':prefs,
      '/me/profile':{id:owner,friend_code:'DG-0123456789'}}
    return route.fulfill({json:data[path] ?? []})
  })

  await page.goto(appUrl)
  await page.getByLabel('電子郵件').fill(user.email)
  await page.getByLabel('密碼').fill('fixture-password')
  await page.getByRole('button',{name:'登入',exact:true}).click()
  const nav = label => page.getByRole('navigation').getByRole('button',{ name:label,exact:true })
  await page.getByLabel('今天有什麼要安排的嗎？').fill('請安排報告')
  await page.getByRole('button',{name:'送出',exact:true}).click()
  await page.getByRole('heading',{name:'小鈴'}).waitFor()
  assert.equal(await page.getByLabel('訊息').inputValue(),'請安排報告')
  assert.equal(await page.getByText('用 Google Maps 找地點',{exact:true}).count(),0)
  await page.getByRole('button',{name:'傳送',exact:true}).click()
  await page.getByRole('alert').filter({hasText:'模型暫時無法完成'}).waitFor()
  await page.getByRole('button',{name:'重試傳送'}).click()
  await page.getByRole('button',{name:'確認套用'}).waitFor()
  const markdown = page.locator('.assistant-markdown')
  assert.equal(await markdown.locator('strong').textContent(),'請確認建議')
  assert.equal(await markdown.getByRole('listitem').textContent(),'週一準備報告')
  assert.equal(await markdown.getByRole('img').count(),0)
  assert.equal(blocks.length,0)

  await nav('行事曆').click()
  assert.equal(await page.getByRole('button',{name:/工作時段：報告/}).count(),0)
  await nav('助理').click()
  await page.getByRole('button',{name:'確認套用'}).click()
  await page.getByText('已安排 1 筆工作時段').waitFor()
  await nav('行事曆').click()
  await page.getByRole('button',{name:/工作時段：報告/}).click()
  assert.equal(await page.getByLabel('備註').inputValue(),'原待辦描述')
  await page.getByRole('button',{name:'週',exact:true}).click()
  await page.getByRole('button',{name:/工作時段：報告/}).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth),true)

  await nav('助理').click()
  await page.getByRole('button',{name:'重新安排'}).click()
  assert.match(await page.getByLabel('訊息').inputValue(),/重新安排/)
  await page.getByRole('button',{name:'傳送',exact:true}).click()
  await page.getByRole('button',{name:'取消建議'}).click()
  await page.getByText('已取消建議',{exact:true}).waitFor()
  assert.deepEqual(decisions,[true,false])
  assert.equal(blocks.length,1)
  console.log('Assistant UI passed: retry idempotency, preview, confirmation, cancel, calendar linkage and mobile week view')
} finally {
  await browser.close()
}

