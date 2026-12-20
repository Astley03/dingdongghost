import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, api, displayTime, errorMessage, localTime, toInstant } from './data'

function formValues(event: FormEvent<HTMLFormElement>) {
  event.preventDefault()
  return new FormData(event.currentTarget)
}
function field(form: FormData,name: string) { return String(form.get(name) ?? '').trim() }

export function useResource<T>(token: string, path: string) {
  const [value,setValue] = useState<T | null>(null)
  const [error,setError] = useState('')
  const [notice,setNotice] = useState('')
  const [busy,setBusy] = useState(false)
  const [version,setVersion] = useState(0)
  useEffect(() => {
    let active = true
    void api<T>(token,path).then(data => { if (active) setValue(data) }).catch(err => {
      if (active) setError(errorMessage(err))
    })
    return () => { active = false }
  },[token,path,version])
  function reload() { setError('');setVersion(version => version+1) }
  async function mutate(method: string, target: string, body?: unknown, callback?: () => unknown) {
    setBusy(true);setError('');setNotice('')
    try {
      await api(token,target,method,body)
      setNotice('操作已儲存。')
      reload()
      if (callback) await callback()
      return true
    } catch (err) { setError(errorMessage(err));return false }
    finally { setBusy(false) }
  }
  return { value,error,notice,busy,mutate,reload,setError,setNotice }
}

function Status({ error, notice, pending, reload }: { error: string; notice: string; pending?: boolean; reload?: () => void }) {
  return <>
    {error && <div><p className="error" role="alert">{error}</p>{reload && <button onClick={reload}>重新讀取</button>}</div>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {pending && !error && <p role="status">載入中…</p>}
  </>
}

const units = { day:'天', week:'週', month:'月', year:'年' }
type Unit = keyof typeof units
interface Series { id: string; title: string; anchor_local: string; timezone: string; unit: Unit; every: number; active: boolean }

export function SeriesPanel({ token, zone, refresh }: { token: string; zone: string; refresh: () => Promise<boolean> }) {
  const source = useResource<Series[]>(token,'/series')
  const [edit,setEdit] = useState<Series | 'new' | null>(null)
  const [newId,setNewId] = useState('')
  const item = edit === 'new' ? null : edit
  return <section className="panel">
    <div className="section-heading"><h3>週期性待辦</h3><button onClick={() => {setNewId(crypto.randomUUID());setEdit('new')}}>建立週期</button></div>
    <Status {...source} pending={!source.value} />
    {edit && <form className="form" key={item?.id ?? 'new'} onSubmit={event => {
      const form = formValues(event)
      void source.mutate(item ? 'PUT' : 'POST','/series' + (item ? '/' + item.id : ''),{
        title:field(form,'title'),anchor_local:field(form,'anchor'),timezone:item?.timezone ?? zone,
        unit:field(form,'unit'),every:Number(field(form,'every')),active:item?.active ?? true,
        ...(!item ? {id:newId} : {}),
      },refresh).then(ok => { if (ok) setEdit(null) })
    }}>
      <label>待辦名稱<input name="title" required maxLength={120} defaultValue={item?.title} /></label>
      <label>第一次截止時間（{item?.timezone ?? zone}）<input name="anchor" type="datetime-local" required
        defaultValue={item?.anchor_local.slice(0,16) ?? localTime(new Date(Date.now()+3600000),zone)} /></label>
      <div className="columns">
        <label>每隔<input name="every" type="number" min="1" max="365" defaultValue={item?.every ?? 1} required /></label>
        <label>週期<select name="unit" defaultValue={item?.unit ?? 'month'}>{Object.entries(units).map(([value,label]) =>
          <option key={value} value={value}>{label}</option>)}</select></label>
      </div>
      <div className="actions"><button className="primary" disabled={source.busy}>儲存週期</button>
        <button type="button" disabled={source.busy} onClick={() => setEdit(null)}>關閉</button></div>
    </form>}
    {source.value?.length === 0 && <p className="empty">還沒有週期性待辦。</p>}
    {source.value?.map(series => <div className="entry" key={series.id}>
      <strong>{series.title}</strong>
      <p className="meta">每 {series.every} {units[series.unit]} · {series.active ? '啟用中' : '已停止'}</p>
      <div className="actions">
        <button disabled={source.busy} onClick={() => setEdit(series)}>調整後續週期</button>
        <button disabled={source.busy} onClick={() => {if (!series.active || window.confirm('停止產生後續待辦？')) void source.mutate('PUT','/series/' + series.id,{
          title:series.title,anchor_local:series.anchor_local,timezone:series.timezone,unit:series.unit,every:series.every,active:!series.active,
        },refresh)}}>{series.active ? '停止週期' : '恢復週期'}</button>
      </div>
    </div>)}
  </section>
}

interface Goal { id: string; title: string; description: string; notes: string; progress: number; target_year: number }
export function Goals({ token, zone }: { token: string; zone: string }) {
  const source = useResource<Goal[]>(token,'/annual-goals')
  const [edit,setEdit] = useState<Goal | 'new' | null>(null)
  const item = edit === 'new' ? null : edit
  return <section className="panel">
    <div className="section-heading"><h3>年度目標</h3><button onClick={() => setEdit('new')}>新增目標</button></div>
    <Status {...source} pending={!source.value} />
    {edit && <form className="form" key={item?.id ?? 'new'} onSubmit={event => {
      const form = formValues(event)
      void source.mutate(item ? 'PUT' : 'POST','/annual-goals' + (item ? '/' + item.id : ''),{
        title:field(form,'title'), description:field(form,'description'),notes:field(form,'notes'),
        progress:Number(field(form,'progress')),target_year:Number(field(form,'year')),
      }).then(ok => { if (ok) setEdit(null) })
    }}>
      <label>目標名稱<input required maxLength={120} name="title" defaultValue={item?.title} /></label>
      <div className="columns">
        <label>年度<input type="number" min="1900" max="2300" name="year" required
          defaultValue={item?.target_year ?? Number(localTime(new Date(),zone).slice(0,4))} /></label>
        <label>進度（%）<input type="number" min="0" max="100" name="progress" required defaultValue={item?.progress ?? 0} /></label>
      </div>
      <label>目標內容<textarea maxLength={2000} name="description" defaultValue={item?.description} /></label>
      <label>補充紀錄<textarea maxLength={2000} name="notes" defaultValue={item?.notes} /></label>
      <div className="actions"><button className="primary" disabled={source.busy}>儲存目標</button>
        <button type="button" onClick={() => setEdit(null)}>關閉</button></div>
    </form>}
    {source.value?.length === 0 && <p className="empty">還沒有年度目標。</p>}
    {source.value?.map(goal => <div className="entry" key={goal.id}>
      <strong>{goal.title}</strong><p>{goal.target_year} 年 · {goal.progress === 100 ? '已達成' : goal.progress + '%'}</p>
      {goal.description && <p className="description">{goal.description}</p>}
      {goal.notes && <p className="description meta">{goal.notes}</p>}
      <div className="actions"><button onClick={() => setEdit(goal)}>編輯目標</button>
        <button disabled={source.busy} className="danger" onClick={() => {if (window.confirm('確定刪除這個目標？')) void source.mutate('DELETE','/annual-goals/' + goal.id)}}>刪除目標</button></div>
    </div>)}
  </section>
}

const types = {
  task_due:'待辦到期前', task_overdue:'逾期待辦', event_start:'行程開始前',
  work_start:'工作時段開始前', manual:'自訂提醒', social:'好友與共享行程',
  daily:'明日摘要', weekly:'下週摘要', journal:'睡前日記',
}
type Kind = keyof typeof types
interface Settings {
  kinds: Kind[]; lead_minutes: number; quiet_start: string | null; quiet_end: string | null
  daily_at: string; weekly_day: number; weekly_at: string; journal_at: string
}
interface Reminder { id: string; title: string; remind_at: string; active: boolean }
interface Job {
  id: string; title: string; body: string; state: string; ready_at: string; notification_id: string | null
  kind: string; entity_id: string | null; calendar_date: string | null; last_error: string | null
}
const states: Record<string,string> = {
  pending:'待發送',sending:'發送中',accepted:'推播服務已接受',failed:'發送失敗',no_device:'已列入站內通知',
  cancelled:'已取消',snoozed:'已延後',
}

export function ReminderPreferences({ token, zone, owner }: { token: string; zone: string; owner: string }) {
  const settings = useResource<Settings>(token,'/reminder-settings')
  const value = settings.value
  return <>
    <section className="panel">
      <h3>提醒與摘要</h3>
      <Status {...settings} pending={!value} />
      {value && <form className="form" key={JSON.stringify(value)} onSubmit={event => {
        const form = formValues(event)
        void settings.mutate('PUT','/reminder-settings',{
          kinds:form.getAll('kind'), lead_minutes:Number(field(form,'lead')),
          quiet_start:field(form,'quiet_start') || null,quiet_end:field(form,'quiet_end') || null,
          daily_at:field(form,'daily'),weekly_day:Number(field(form,'weekly_day')),
          weekly_at:field(form,'weekly'),journal_at:field(form,'journal'),
        })
      }}>
        <div className="checklist">{Object.entries(types).map(([kind,label]) =>
          <label key={kind}><input name="kind" type="checkbox" value={kind} defaultChecked={value.kinds.includes(kind as Kind)} />{label}</label>)}</div>
        <label>提前幾分鐘提醒<input type="number" name="lead" min="0" max="10080" required defaultValue={value.lead_minutes} /></label>
        <div className="columns">
          <label>安靜開始<input type="time" name="quiet_start" defaultValue={value.quiet_start?.slice(0,5)} /></label>
          <label>安靜結束<input type="time" name="quiet_end" defaultValue={value.quiet_end?.slice(0,5)} /></label>
          <label>明日摘要<input type="time" name="daily" required defaultValue={value.daily_at.slice(0,5)} /></label>
          <label>睡前日記<input type="time" name="journal" required defaultValue={value.journal_at.slice(0,5)} /></label>
          <label>下週摘要日期<select name="weekly_day" defaultValue={value.weekly_day}>{['日','一','二','三','四','五','六'].map((day,index) =>
            <option value={index} key={day}>星期{day}</option>)}</select></label>
          <label>下週摘要時間<input type="time" name="weekly" required defaultValue={value.weekly_at.slice(0,5)} /></label>
        </div>
        <button className="primary" disabled={settings.busy}>儲存提醒設定</button>
      </form>}
    </section>
    <ManualReminders token={token} zone={zone} />
    <PushSettings token={token} owner={owner} />
  </>
}

function ManualReminders({ token, zone }: { token: string; zone: string }) {
  const data = useResource<Reminder[]>(token,'/reminders')
  const [edit,setEdit] = useState<Reminder | 'new' | null>(null)
  const item = edit === 'new' ? null : edit
  return <section className="panel">
    <div className="section-heading"><h3>自訂提醒</h3><button onClick={() => setEdit('new')}>新增</button></div>
    <Status {...data} pending={!data.value} />
    {edit && <form className="form" key={item?.id ?? 'new'} onSubmit={event => {
      const form = formValues(event)
      try {
        void data.mutate(item ? 'PUT' : 'POST','/reminders' + (item ? '/' + item.id : ''),{
          title:field(form,'title'),remind_at:toInstant(field(form,'at'),zone),active:form.has('active'),
        }).then(ok => { if (ok) setEdit(null) })
      } catch (err) { data.setError(errorMessage(err)) }
    }}>
      <label>提醒名稱<input name="title" required maxLength={120} placeholder="例如：去超商領包裹" defaultValue={item?.title} /></label>
      <label>提醒時間<input name="at" type="datetime-local" required
        defaultValue={localTime(item?.remind_at ?? new Date(Date.now()+3600000),zone)} /></label>
      <div className="checklist"><label><input name="active" type="checkbox" defaultChecked={item?.active ?? true} />啟用這則提醒</label></div>
      <div className="actions"><button className="primary" disabled={data.busy}>儲存提醒</button>
        <button type="button" onClick={() => setEdit(null)}>關閉</button></div>
    </form>}
    {data.value?.length === 0 && <p className="empty">包裹取件、票券開賣或會前準備都可以在這裡設定。</p>}
    {data.value?.map(row => <div key={row.id} className="entry">
      <strong>{row.title}</strong><p className="meta">{displayTime(row.remind_at,zone)} · {row.active ? '啟用' : '停用'}</p>
      <div className="actions"><button onClick={() => setEdit(row)}>編輯</button><button className="danger" disabled={data.busy}
        onClick={() => {if (window.confirm('確定刪除這則提醒？')) void data.mutate('DELETE','/reminders/' + row.id)}}>刪除</button></div>
    </div>)}
  </section>
}

export function ReminderHistory({ token, zone, current, read, open }: {
  token: string; zone: string; current?: string
  read: (id: string) => string | null | undefined
  open: (job: Job) => void
}) {
  const source = useResource<Job[]>(token,'/reminder-history')
  const [snooze,setSnooze] = useState(15)
  return <section className="panel">
    <div className="section-heading"><h3>提醒紀錄</h3><button onClick={source.reload}>更新紀錄</button></div>
    <Status {...source} pending={!source.value} />
    {source.value?.length === 0 && <p className="empty">還沒有提醒紀錄。</p>}
    {!!source.value?.length && <label className="sort">延後時間<select value={snooze} onChange={event => setSnooze(Number(event.target.value))}>
      {[5,15,30,60,1440].map(minutes => <option key={minutes} value={minutes}>{minutes === 1440 ? '一天' : minutes + ' 分鐘'}</option>)}
    </select></label>}
    {source.value?.map(job => <article className={'entry' + (current && [job.id,job.notification_id].includes(current) ? ' highlighted' : '')} key={job.id}>
      <strong>{job.title}</strong><p className="meta">{displayTime(job.ready_at,zone)} · {states[job.state] ?? job.state}
        {job.notification_id && ` · ${read(job.notification_id) ? '已讀' : '未讀'}`}
        {job.last_error === 'partial_failure' && ' · 部分裝置發送失敗'}</p>
      {job.body && <p className="description">{job.body}</p>}
      <div className="actions"><button onClick={() => open(job)}>開啟提醒</button>
        {!['sending','cancelled'].includes(job.state) && job.kind !== 'test' && <button disabled={source.busy} onClick={() =>
          void source.mutate('PUT','/reminder-history/' + job.id + '/snooze',{ minutes:snooze })}>稍後提醒</button>}
      </div>
    </article>)}
  </section>
}

interface Device { id: string; label: string; created_at: string }
const currentDeviceKey = 'dingdongghost-device'
const currentDeviceOwnerKey = 'dingdongghost-device-owner'

export async function clearLocalPush(token: string) {
  const id = localStorage.getItem(currentDeviceKey)
  if (id) await api(token,'/push/devices/' + id,'DELETE')
  if ('serviceWorker' in navigator && 'PushManager' in window) {
    const worker = await navigator.serviceWorker.getRegistration()
    const subscription = await worker?.pushManager.getSubscription()
    if (subscription && !await subscription.unsubscribe()) throw new Error('無法取消這台裝置的通知訂閱，請重試。')
  }
  localStorage.removeItem(currentDeviceKey)
  localStorage.removeItem(currentDeviceOwnerKey)
}

function publicKey(value: string) {
  return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(value.length/4)*4,'=')),char => char.charCodeAt(0))
}

function PushSettings({ token, owner }: { token: string; owner: string }) {
  const devices = useResource<Device[]>(token,'/push/devices')
  const config = useResource<{ public_key: string }>(token,'/push/config')
  const [busy,setBusy] = useState(false)
  const [label,setLabel] = useState('')
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  async function subscribe() {
    const key = config.value?.public_key
    if (!supported || !key) return
    setBusy(true);devices.setError('');devices.setNotice('')
    try {
      if (await Notification.requestPermission() !== 'granted') throw new Error('通知權限尚未開啟。')
      const worker = await navigator.serviceWorker.getRegistration()
      if (!worker?.active) throw new Error('應用程式仍在準備，請重新整理後再試。')
      let existing = await worker.pushManager.getSubscription()
      if (existing && (!localStorage.getItem(currentDeviceKey) || localStorage.getItem(currentDeviceOwnerKey) !== owner)) {
        await existing.unsubscribe()
        existing = null
        localStorage.removeItem(currentDeviceKey)
        localStorage.removeItem(currentDeviceOwnerKey)
      }
      const subscription = existing ?? await worker.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:publicKey(key)})
      const { endpoint,keys } = subscription.toJSON()
      if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error('無法讀取瀏覽器推播訂閱。')
      try {
        const result = await api<{id:string}>(token,'/push/devices','POST',{
          endpoint,p256dh:keys.p256dh,auth_secret:keys.auth,label:label.trim() || '目前裝置',
        })
        localStorage.setItem(currentDeviceKey,result.id)
        localStorage.setItem(currentDeviceOwnerKey,owner)
      } catch (err) {
        if (!existing) await subscription.unsubscribe()
        throw err
      }
      devices.reload();devices.setNotice('這台裝置已允許貼心鬼推播。')
    } catch (err) {
      devices.setError(err instanceof ApiError && err.code === 'duplicate' ? '請先清除本機已存在的通知訂閱，再重新開啟。' : errorMessage(err))
    } finally { setBusy(false) }
  }
  async function remove(id: string) {
    setBusy(true)
    try {
      if (id === localStorage.getItem(currentDeviceKey)) await clearLocalPush(token)
      else await api(token,'/push/devices/' + id,'DELETE')
      devices.reload();devices.setNotice('已取消裝置訂閱。')
    } catch (err) { devices.setError(errorMessage(err)) }
    finally { setBusy(false) }
  }
  return <section className="panel">
    <h3>裝置推播</h3>
    <Status {...devices} pending={!devices.value} />
    {config.error && <p className="error" role="alert">{config.error}</p>}
    {!config.value?.public_key && !config.error && <p className="meta">{config.value ? '伺服器尚未啟用推播。' : '讀取推播設定中…'}</p>}
    {config.value?.public_key && !supported && <p className="meta">請先將貼心鬼加入 iPhone 主畫面，再從圖示開啟。Android 請使用支援通知的瀏覽器。</p>}
    {config.value?.public_key && supported && <div className="form">
      <label>裝置名稱<input maxLength={60} placeholder="例如：我的 iPhone" value={label} onChange={event => setLabel(event.target.value)} /></label>
      <div className="actions"><button disabled={busy || Boolean(devices.value?.some(device => device.id === localStorage.getItem(currentDeviceKey)))}
        onClick={() => void subscribe()}>開啟這台裝置通知</button>
        <button disabled={busy || devices.busy || !devices.value?.length}
          onClick={() => void devices.mutate('POST','/push/test',undefined,() => devices.setNotice('測試通知已排入發送，請查看通知中心。'))}>發送測試通知</button></div>
    </div>}
    {devices.value?.map(device => <div key={device.id} className="entry">
      <strong>{device.label}{device.id === localStorage.getItem(currentDeviceKey) && '（目前裝置）'}</strong>
      <button disabled={busy} onClick={() => void remove(device.id)}>取消訂閱</button>
    </div>)}
  </section>
}
