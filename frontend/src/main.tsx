import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { FormEvent } from 'react'
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { ApiError, api, demoMode, displayTime, errorMessage, labels, loadDashboard, localTime, supabase } from './data'
import type { CalendarEvent, Dashboard, Friend, Invitation, Task } from './data'
import { Calendar, Empty, PreferencesForm, Tasks } from './planner'
import { AssistantChat } from './assistant'
import type { JournalSuggestion } from './assistant'
import { Home } from './home'
import { Ghost } from './ghost'
import { Journal } from './journal'
import { DemoApp, DemoLinks } from './demo'
import { ReviewInvite, YearReview } from './year-review'
import { clearLocalPush, Goals, ReminderHistory, ReminderPreferences, SeriesPanel } from './life'
import { InstallGuide, OfflineNotice } from './install'
import type { Save } from './planner'
import './style.css'

function Mascot() {
  return <img className="mascot" src="/ghost.svg" alt="" width="45" height="45" />
}

function Login({ client, initialError }: { client: SupabaseClient; initialError: string }) {
  const [register, setRegister] = useState(false)
  const [reset, setReset] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState(initialError)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const email = String(fields.get('email')).trim()
    const password = String(fields.get('password'))
    setNotice('')
    setError('')
    setBusy(true)
    try {
      if (reset) {
        const redirectTo = new URL('/',window.location.origin)
        redirectTo.searchParams.set('recovery','1')
        const { error } = await client.auth.resetPasswordForEmail(email,{ redirectTo:redirectTo.href })
        if (error) {
          setError(error.status === 429 ? '重設郵件寄送過於頻繁，請稍後再試。' : '目前無法寄送重設郵件，請稍後再試。')
        } else {
          setNotice('如果這個電子郵件有帳號，你會收到重設密碼連結。')
        }
        return
      }
      const result = register
        ? await client.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } })
        : await client.auth.signInWithPassword({ email, password })
      if (result.error) {
        const messages: Record<string, string> = {
          email_not_confirmed: '請先到信箱完成電子郵件驗證。',
          invalid_credentials: '電子郵件或密碼有誤。',
          weak_password: '密碼未達到專案的強度要求。',
          over_email_send_rate_limit: '驗證郵件寄送過於頻繁，請稍後再試。',
        }
        if (result.error.code === 'user_already_exists') {
          setNotice('請用此信箱登入，或查看信箱中的驗證郵件。')
        } else {
          setError(messages[result.error.code ?? ''] ?? '驗證服務無法完成操作，請確認資料或稍後再試。')
        }
      } else if (register && !result.data.session) {
        setNotice('請查看電子郵件中的驗證連結，驗證後即可登入。')
      }
    } catch {
      setError('目前無法連線至驗證服務。')
    } finally {
      setBusy(false)
    }
  }

  return <main className="auth panel">
    <Mascot /><h1>貼心鬼</h1><p className="meta">DingDongGhost</p>
    <h2>{reset ? '忘記密碼' : register ? '建立帳號' : '登入'}</h2>
    {error && <p role="alert" className="error">{error}</p>}
    {notice && <p role="status" className="notice">{notice}</p>}
    <form className="form" onSubmit={submit}>
      <label>電子郵件<input name="email" type="email" required autoComplete="email" /></label>
      {!reset && <label>密碼<input key={String(register)} name="password" type="password" required minLength={register ? 8 : undefined}
        autoComplete={register ? 'new-password' : 'current-password'} /></label>}
      <button className="primary" disabled={busy}>{busy ? '處理中…' : reset ? '寄送重設連結' : register ? '註冊' : '登入'}</button>
    </form>
    <div className="actions switch">
      <button disabled={busy} onClick={() => {
        if (reset) setReset(false)
        else setRegister(!register)
        setNotice(''); setError('')
      }}>{reset ? '返回登入' : register ? '已有帳號，前往登入' : '建立新帳號'}</button>
      {!register && !reset && <button disabled={busy} onClick={() => {setReset(true);setNotice('');setError('')}}>忘記密碼</button>}
    </div>
    <InstallGuide />
    <DemoLinks />
  </main>
}

function AuthenticatedApp({ client }: { client: SupabaseClient }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [initialError, setInitialError] = useState('')
  const [recovering,setRecovering] = useState(false)
  useEffect(() => {
    const { data: { subscription } } = client.auth.onAuthStateChange((event, next) => {
      if (event === 'PASSWORD_RECOVERY' && next) setRecovering(true)
      if (event === 'INITIAL_SESSION' && !next) {
        const recovery = new URLSearchParams(window.location.search).has('recovery')
        if (recovery || new URLSearchParams(window.location.hash.slice(1)).has('error')) {
          setInitialError(recovery ? '重設密碼連結已失效，請重新申請。' : '驗證連結已失效，請確認信箱或重新註冊。')
        }
      }
      setSession(next)
    })
    return () => subscription.unsubscribe()
  }, [client])

  if (session === undefined) return <main className="auth panel"><p role="status">正在確認登入狀態…</p></main>
  if (!session) return <Login client={client} initialError={initialError} />
  if (recovering) return <ChangePassword client={client} done={() => {
    window.history.replaceState(null,'','/')
    setRecovering(false)
  }} />
  return <Workspace key={session.user.id} session={session} client={client} />
}

function ChangePassword({ client, done }: { client:SupabaseClient; done:() => void }) {
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [success,setSuccess] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const password = String(fields.get('password'))
    if (password !== fields.get('repeat')) { setError('兩次密碼不一致。'); return }
    setBusy(true);setError('')
    try {
      const { error } = await client.auth.updateUser({password})
      if (error) setError(error.code === 'same_password' ? '請使用與原本不同的密碼。' : '密碼更新失敗。請確認強度或重新申請連結。')
      else setSuccess(true)
    } catch { setError('目前無法連線，請稍後再試。') }
    finally { setBusy(false) }
  }
  return <main className="auth panel">
    <Mascot /><h1>設定新密碼</h1>
    {error && <p role="alert" className="error">{error}</p>}
    {success ? <><p role="status" className="notice">密碼已更新。</p><button onClick={done}>進入貼心鬼</button></>
      : <form className="form" onSubmit={submit}>
        <label>新密碼<input type="password" name="password" autoComplete="new-password" required minLength={8} /></label>
        <label>再輸入一次<input type="password" name="repeat" autoComplete="new-password" required minLength={8} /></label>
        <button className="primary" disabled={busy}>儲存新密碼</button>
      </form>}
  </main>
}

function Social({ data, zone, save, search, activeId }: {
  data: Dashboard; zone: string; save: Save; search: (code: string) => Promise<Pick<Friend, 'friend_code' | 'display_name'>>; activeId: string
}) {
  const [found, setFound] = useState<Pick<Friend, 'friend_code' | 'display_name'> | null>(null)
  const [searchError, setSearchError] = useState('')
  const [searching, setSearching] = useState(false)
  const [copyMessage, setCopyMessage] = useState('')

  async function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFound(null)
    setSearchError('')
    setSearching(true)
    try {
      setFound(await search(String(new FormData(event.currentTarget).get('code')).trim()))
    } catch (error) {
      setSearchError(errorMessage(error))
    } finally {
      setSearching(false)
    }
  }

  async function respond(invitation: Invitation, action: 'accept' | 'decline' | 'leave' | 'withdraw') {
    if ((action === 'leave' || action === 'withdraw') && !window.confirm('確定移除此共享關係？')) return
    if (action === 'accept' && invitation.conflict && !window.confirm('這段時間已有行程。確定保留原有安排並接受邀請？')) return
    await save('/invitations/' + invitation.id, 'PUT', { action, allow_conflict: action === 'accept' && invitation.conflict })
  }

  return <section>
    <h2>好友與共享</h2>
    <section className="panel">
      <h3>我的公開好友 ID</h3>
      <div className="actions"><code>{data.profile.friend_code}</code><button onClick={async () => {
        try { await navigator.clipboard.writeText(data.profile.friend_code); setCopyMessage('已複製好友 ID。') }
        catch { setCopyMessage('無法自動複製，請選取上方好友 ID。') }
      }}>複製</button></div>
      {copyMessage && <p role="status">{copyMessage}</p>}
      <form className="actions share" onSubmit={find}>
        <label>搜尋好友 ID<input name="code" placeholder="DG-0123456789" pattern="[Dd][Gg]-[0-9A-Fa-f]{10}" required /></label>
        <button disabled={searching}>{searching ? '搜尋中…' : '搜尋'}</button>
      </form>
      {searchError && <p role="alert" className="error">{searchError}</p>}
      {found && <div className="actions">
        <span>{found.display_name} · {found.friend_code}</span><button className="primary" onClick={async () => {
          if (await save('/friends/requests', 'POST', { friend_code: found.friend_code })) setFound(null)
        }}>送出好友申請</button>
      </div>}
    </section>
    <section className="panel">
      <h3>好友申請</h3>
      {!data.friendRequests.length && <Empty>目前沒有好友申請。</Empty>}
      {data.friendRequests.map(request => <article className={request.id === activeId ? 'entry highlighted' : 'entry'} key={request.id}>
        <strong>{request.friend_code}</strong>
        <p className="meta">{request.direction === 'incoming' ? '收到' : '送出'} · {labels[request.status]}</p>
        {request.direction === 'incoming' && request.status === 'pending' &&
          <div className="actions">
            <button className="primary" onClick={() => void save('/friends/requests/' + request.id, 'PUT', { accept: true })}>接受</button>
            <button onClick={() => void save('/friends/requests/' + request.id, 'PUT', { accept: false })}>拒絕</button>
          </div>}
      </article>)}
    </section>
    <section className="panel">
      <h3>共享行程邀請</h3>
      {!data.invitations.length && <Empty>目前沒有共享邀請。</Empty>}
      {data.invitations.map(invite => <article className={invite.id === activeId ? 'entry highlighted' : 'entry'} key={invite.id}>
        <strong>{invite.title ?? '共享行程邀請'}</strong>
        <p className="meta">{invite.direction === 'incoming' ? '來自' : '邀請'} {invite.friend_code} · {labels[invite.status]}</p>
        {invite.start_at && invite.end_at && <p>{displayTime(invite.start_at, zone)} 至 {displayTime(invite.end_at, zone)}</p>}
        {invite.status === 'pending' && <p className="meta">回覆期限 {displayTime(invite.expires_at, zone)}</p>}
        {invite.status === 'pending' && invite.direction === 'incoming' &&
          <>
            {invite.conflict && <p className="warning">這段時間已有行程。接受後會保留兩筆行程。</p>}
            <div className="actions"><button className="primary" onClick={() => void respond(invite, 'accept')}>接受邀請</button>
              <button onClick={() => void respond(invite, 'decline')}>拒絕邀請</button></div>
          </>}
        {invite.direction === 'outgoing' && ['pending', 'accepted'].includes(invite.status) &&
          <button onClick={() => void respond(invite, 'withdraw')}>撤回共享</button>}
        {invite.direction === 'incoming' && invite.status === 'accepted' &&
          <button onClick={() => void respond(invite, 'leave')}>退出行程</button>}
      </article>)}
    </section>
    <section className="panel">
      <h3>好友名單</h3>
      {!data.friends.length && <Empty>目前沒有好友。</Empty>}
      {data.friends.map(friend => <p key={friend.id}>{friend.display_name} · {friend.friend_code}</p>)}
    </section>
  </section>
}

const tabs = { home: '首頁', tasks: '待辦', events: '行事曆', assistant: '助理', journal: '日記', social: '好友', inbox: '通知', me: '我的', review: '年度回顧' } as const
type Tab = keyof typeof tabs
const primary = ['home','events','assistant','journal','me'] as const
const tabIcons = {home:'⌂',events:'▦',assistant:'✦',journal:'♡',me:'◯'}

function linkedPage() {
  const params = new URLSearchParams(window.location.search)
  const view = params.get('view')
  const tab: Tab = view === 'journal' || view === 'tasks' || view === 'events' || view === 'inbox' ? view : 'home'
  const day = params.get('day') ?? ''
  const activeId = params.get('item') ?? params.get('notice') ?? ''
  return { tab, day:/^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) ? day : '', activeId }
}

function Workspace({ session, client }: { session: Session; client: SupabaseClient }) {
  const token = session.access_token
  const [data, setData] = useState<Dashboard | null>(null)
  const [tab, setTab] = useState<Tab>(() => linkedPage().tab)
  const [jump, setJump] = useState<{
    fresh: boolean; count: number; activeId: string; day: string; message?: string; focusTaskId?: string
    prefill?: { title: string; description: string }; journalDraft?: JournalSuggestion
  }>(() => ({ fresh:false,count:0,activeId:linkedPage().activeId,day:linkedPage().day }))
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const refreshing = useRef<AbortController | null>(null)
  const handledNotice = useRef('')

  const refresh = useCallback(async (quiet = false) => {
    refreshing.current?.abort()
    const request = new AbortController()
    refreshing.current = request
    try {
      const updated = await loadDashboard(token,request.signal)
      if (request.signal.aborted) return false
      setData(updated)
      const noticeId = new URLSearchParams(window.location.search).get('notice')
      if (noticeId && noticeId !== handledNotice.current &&
        updated.notifications.some(row => row.id === noticeId && !row.read_at)) {
        handledNotice.current = noticeId
        void api(token,'/notifications/' + noticeId + '/read','PUT').then(result => {
          setData(current => current && ({
            ...current,notifications:current.notifications.map(row => row.id === noticeId ? result as typeof row : row),
          }))
        }).catch(() => { handledNotice.current = '' })
      }
      return true
    } catch (err) {
      if (!request.signal.aborted && !quiet) setError(errorMessage(err))
      return false
    } finally {
      if (refreshing.current === request) refreshing.current = null
    }
  }, [token])

  useEffect(() => {
    void refresh()
    const onFocus = () => {
      if (!lock.current && !refreshing.current && !document.querySelector('form.editor')) void refresh(true)
    }
    window.addEventListener('focus', onFocus)
    const timer = window.setInterval(() => { if (!document.hidden) onFocus() }, 120000)
    return () => {
      refreshing.current?.abort()
      window.removeEventListener('focus', onFocus)
      window.clearInterval(timer)
    }
  }, [refresh])

  function navigate(destination: Tab, fresh = false, activeId = '', extras: Partial<Pick<typeof jump,'day'|'message'|'focusTaskId'|'prefill'|'journalDraft'>> = {}) {
    setJump(previous => ({ fresh, count:previous.count+1, activeId, day:'', ...extras }))
    setTab(destination)
    setError('')
    setNotice('')
    window.scrollTo(0, 0)
  }

  useEffect(() => {
    const message = (event: MessageEvent<{ url?: string }>) => {
      if (!event.data?.url) return
      const url = new URL(event.data.url,window.location.origin)
      if (url.origin !== window.location.origin || url.pathname !== '/') return
      window.location.assign(url.href)
    }
    navigator.serviceWorker?.addEventListener('message',message)
    return () => navigator.serviceWorker?.removeEventListener('message',message)
  },[])

  const save: Save = async (path, method, body) => {
    if (lock.current) return false
    lock.current = true
    refreshing.current?.abort()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (path === '/tasks' || /^\/tasks\/[^/]+$/.test(path)) {
        const stored = await api<Task | undefined>(token, path, method, body)
        const id = stored?.id ?? path.slice('/tasks/'.length)
        setData(previous => {
          if (!previous) return previous
          const tasks = stored && previous.tasks.some(task => task.id === id)
            ? previous.tasks.map(task => task.id === id ? stored : task)
            : [...(stored ? [stored] : []), ...previous.tasks.filter(task => task.id !== id)]
          tasks.sort((a, b) => (a.due_at ? Date.parse(a.due_at) : Number.MAX_VALUE) - (b.due_at ? Date.parse(b.due_at) : Number.MAX_VALUE))
          return { ...previous, tasks }
        })
        setNotice('待辦已儲存。')
        void refresh(true)
        return true
      } else if (path === '/events' || /^\/events\/[^/]+$/.test(path)) {
        const stored = await api<CalendarEvent | undefined>(token,path,method,body)
        const id = stored?.id ?? path.slice('/events/'.length)
        setData(previous => {
          if (!previous) return previous
          const remaining = previous.events.filter(event => event.id !== id)
          const events = (stored ? [...remaining,stored] : remaining)
            .sort((a,b) => Date.parse(a.start_at)-Date.parse(b.start_at))
          return { ...previous,events }
        })
        setNotice('行程已儲存。')
        void refresh(true)
        return true
      } else {
        await api(token, path, method, body)
      }
      const loaded = await refresh()
      setNotice(loaded ? '操作已儲存。' : '操作已儲存，請重新整理以更新畫面。')
      return true
    } catch (err) {
      if (err instanceof ApiError && err.code === 'schedule_conflict') await refresh()
      setError(errorMessage(err))
      return false
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  async function signOut() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try {
      await clearLocalPush(token)
      const { error: signOutError } = await client.auth.signOut({ scope: 'local' })
      if (signOutError) setError('登出失敗，請稍後再試。')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const unread = data?.notifications.filter(notification => !notification.read_at).length ?? 0
  const zone = data?.preferences.timezone ?? 'Asia/Taipei'
  return <div className="shell" data-theme={data?.preferences.theme ?? 'cream'}>
    <header><div className="header-inner">
      <div className="brand"><Mascot /><div><h1>貼心鬼</h1><p>{data?.preferences.assistant_name ?? 'DingDong'}</p></div></div>
      <div className="actions">
        {data?.preferences.onboarded && <button aria-label="通知中心" onClick={() => navigate('inbox')}>
          通知{unread > 0 && <span className="counter" aria-label={unread + ' 則未讀'}>{unread}</span>}
        </button>}
        {!data?.preferences.onboarded && <button onClick={() => void signOut()} disabled={busy}>登出</button>}
      </div>
    </div></header>
    {data?.preferences.onboarded && <nav aria-label="主要導覽">
      {primary.map(key => <button key={key} aria-current={tab === key ? 'page' : undefined} onClick={() => navigate(key)}>
        <span className="nav-icon" aria-hidden="true">{key === 'assistant' ? <Ghost outline /> : tabIcons[key]}</span>{tabs[key]}
      </button>)}
    </nav>}
    <main className={data?.preferences.onboarded ? 'with-nav' : undefined}>
      {(error || notice) && <div className="feedback">
        {error && <p role="alert" className="error">{error}</p>}
        {notice && <p role="status" className="notice">{notice}</p>}
      </div>}
      {busy && <p role="status">處理中…</p>}
      {!data && (error ? <button onClick={() => { setError(''); void refresh() }}>重新讀取</button> : <p role="status">載入資料中…</p>)}
      {data && <fieldset className="workspace" disabled={busy}>
        {!data.preferences.onboarded ? <PreferencesForm value={data.preferences} save={save} first /> :
          <>
            {(tab === 'home' || tab === 'journal') &&
              <ReviewInvite owner={data.profile.id} zone={zone} open={() => navigate('review')} />}
            {tab === 'home' && <Home data={data} zone={zone} save={save}
              openCalendar={(day,item) => navigate('events',false,item,{day})}
              openTasks={(id,fresh) => navigate('tasks',fresh,id)}
              openAssistant={(message,focusTaskId) => navigate('assistant',false,'',{message,focusTaskId})}
              newEvent={() => navigate('events',true)} />}
            {tab === 'tasks' && <>
              <Tasks key={jump.count} tasks={data.tasks} zone={zone} save={save} initialNew={jump.fresh} initialId={jump.activeId}
                onReplan={task => navigate('assistant',false,'',{message:`請幫我改期「${task.title}」。`,focusTaskId:task.id})} />
              <SeriesPanel token={token} zone={zone} refresh={refresh} />
            </>}
            {tab === 'events' && <>
              <button className="section-shortcut" onClick={() => navigate('tasks')}>完整待辦</button>
              <Calendar key={jump.count} events={data.events} tasks={data.tasks} workBlocks={data.workBlocks} zone={zone} own={data.profile.id}
                friends={data.friends} save={save} initialNew={jump.fresh} initialDay={jump.day} initialId={jump.activeId} prefill={jump.prefill} />
            </>}
            {tab === 'assistant' && <AssistantChat key={jump.count} token={token} zone={zone} name={data.preferences.assistant_name}
              refreshDashboard={refresh} initialMessage={jump.message} focusTaskId={jump.focusTaskId}
              openJournal={journalDraft => navigate('journal',false,'',{journalDraft})} />}
            {tab === 'journal' && <>
              <button className="section-shortcut" onClick={() => navigate('review')}>我的年度回顧</button>
              <Journal key={jump.count} token={token} client={client} owner={data.profile.id}
                zone={zone} initialDay={jump.day} suggestion={jump.journalDraft} />
            </>}
            {tab === 'review' && <YearReview token={token} client={client} initialYear={Number(localTime(new Date(), zone).slice(0, 4))}
              assistant={data.preferences.assistant_name} onBack={() => navigate('journal')}
              onGoals={() => navigate('me', false, 'annual-goals')} />}
            {tab === 'social' && <Social data={data} zone={zone} save={save} activeId={jump.activeId}
              search={code => api(token, '/friends/search?' + new URLSearchParams({ code }))} />}
            {tab === 'inbox' && <section>
              <div className="section-heading"><h2>通知中心</h2><button onClick={() => { setError(''); void refresh() }}>重新整理</button></div>
              {!data.notifications.some(notification => notification.type !== 'reminder') && <Empty>目前沒有好友或共享通知。</Empty>}
              <div className="list">{data.notifications.filter(notification => notification.type !== 'reminder').map(notification => {
                const linked = data.invitations.some(item => item.id === notification.entity_id) ||
                  data.friendRequests.some(item => item.id === notification.entity_id)
                return <article className="item" key={notification.id}>
                  <h3>{labels[notification.type] ?? '站內通知'}</h3>
                  <p className="meta">{displayTime(notification.created_at, zone)} · {notification.read_at ? '已讀' : '未讀'}</p>
                  <div className="actions">
                    {linked && <button onClick={async () => {
                      if (notification.read_at || await save('/notifications/' + notification.id + '/read', 'PUT'))
                        navigate('social', false, notification.entity_id)
                    }}>查看邀請</button>}
                    {!notification.read_at && <button onClick={() => void save('/notifications/' + notification.id + '/read', 'PUT')}>標為已讀</button>}
                  </div>
                </article>
              })}</div>
              <ReminderHistory token={token} zone={zone} current={jump.activeId}
                read={id => data.notifications.find(notification => notification.id === id)?.read_at}
                open={job => void (async () => {
                  if (job.notification_id && !data.notifications.find(notification => notification.id === job.notification_id)?.read_at)
                    await save('/notifications/' + job.notification_id + '/read','PUT')
                  if (job.kind === 'journal') navigate('journal',false,'',{day:job.calendar_date ?? ''})
                  else if (['task_due','task_overdue'].includes(job.kind)) navigate('tasks',false,job.entity_id ?? '')
                  else if (['event_start','work_start'].includes(job.kind)) navigate('events',false,job.entity_id ?? '')
                  else navigate('inbox',false,job.notification_id ?? job.id)
                })()} />
            </section>}
            {tab === 'me' && <section><div className="section-heading"><h2>我的</h2><button onClick={() => void signOut()}>登出</button></div>
              <form className="panel form" onSubmit={event => {
                event.preventDefault()
                void save('/me/profile','PUT',{display_name:String(new FormData(event.currentTarget).get('name')).trim()})
              }}>
                <label>顯示名稱<input name="name" required maxLength={60} defaultValue={data.profile.display_name} /></label>
                <button>儲存名稱</button>
              </form>
              <PreferencesForm value={data.preferences} save={save} first={false} />
              <section className="panel"><h3>好友與共享</h3>
                <button onClick={() => navigate('social')}>好友與邀請</button>
              </section>
              <InstallGuide />
              <ReminderPreferences token={token} zone={zone} owner={data.profile.id} />
              <div id="annual-goals" ref={element => {
                if (element && jump.activeId === 'annual-goals') requestAnimationFrame(() => element.scrollIntoView({ block: 'start' }))
              }}>
                <Goals token={token} zone={zone} />
              </div>
              <section className="panel"><h3>年度回顧</h3>
                <button onClick={() => navigate('review')}>我的年度回顧</button><DemoLinks />
              </section>
              <section className="panel"><h3>操作紀錄</h3>
                {!data.activity.length && <Empty>目前沒有操作紀錄。</Empty>}
                {data.activity.map(activity => <div className="entry" key={activity.id}>
                  {labels[activity.entity_type]} · {labels[activity.action]}<small className="meta">　{displayTime(activity.occurred_at, zone)}</small>
                </div>)}
              </section>
            </section>}
          </>}
      </fieldset>}
    </main>
  </div>
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => undefined)
  })
}

createRoot(document.getElementById('root')!).render(<>
  <OfflineNotice />
  {demoMode === 'review' || demoMode === 'life' ? <DemoApp mode={demoMode} />
    : supabase ? <AuthenticatedApp client={supabase} /> : <main className="auth panel">
    <Mascot /><h1>貼心鬼</h1><p role="alert">尚未設定 Supabase。請依 README 設定前端環境變數。</p>
  </main>}
</>,
)

