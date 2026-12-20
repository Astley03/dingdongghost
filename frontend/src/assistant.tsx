import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import Markdown from 'react-markdown'
import { ApiError, api, displayTime, errorMessage, labels } from './data'

interface Block { start_at: string; end_at: string }
interface Preview {
  title: string
  description?: string
  priority?: string
  status?: string
  due_at?: string | null
  start_at?: string
  end_at?: string
  blocks?: Block[]
  minutes?: number
  remaining_minutes?: number | null
  estimated_minutes?: number | null
  replaces?: number
  note?: string
}
interface Proposal { kind: string; preview: Preview }
interface Assessment {
  title: string
  note?: string
  remaining_minutes?: number
  baseline_missing?: number
  missing_minutes?: number
  affected_existing_blocks?: number
  work_days?: number
  concentrated?: boolean
}
interface Turn {
  id: string
  message: string
  reply: string
  tools: { tool: string; summary: string; error?: boolean; assessment?: Assessment[] }[]
  state: 'answered' | 'pending' | 'cancelled' | 'applied'
  proposal?: Proposal | null
  outcome?: { block_ids?: string[] }
  journal_draft?: JournalSuggestion
}
interface Message { id: string; message: string; focus_task_id?: string }

export interface JournalSuggestion { original: string; draft: string }

const actions: Record<string, string> = {
  task_create: '新增待辦', task_edit: '更新待辦', event_create: '新增固定行程', event_edit: '更新固定行程',
  plan: '安排工作時段', block_cancel: '取消工作時段', block_move: '改期工作時段', block_complete: '記錄完成工時',
  reminder_create:'新增提醒',reminder_edit:'修改提醒',series_create:'建立週期待辦',
}
const tools: Record<string, string> = {
  list_tasks: '查詢待辦', list_events: '查詢日曆', get_preferences: '查詢偏好', get_availability: '查詢空檔',
  draft_task: '待辦建議', draft_event: '行程建議', draft_plan: '排程建議', draft_block_change: '工作時段建議', what_if: '假設分析',
  list_reminders:'查詢提醒',list_overdue:'查詢逾期待辦',draft_reminder:'提醒建議',draft_series:'週期建議',
  prepare_journal:'整理日記草稿',
}

function PreviewDetails({ proposal, zone }: { proposal: Proposal; zone: string }) {
  const p = proposal.preview
  const when = (value: string) => displayTime(value, zone)
  return <>
    <h4>{actions[proposal.kind] ?? '建議'} · {p.title}</h4>
    {p.status && <p>狀態 {labels[p.status]}</p>}
    {p.priority && <p>優先程度 {labels[p.priority]}</p>}
    {p.description && <p className="description">{p.description}</p>}
    {p.due_at && <p>截止 {when(p.due_at)}</p>}
    {p.due_at === null && <p>無截止日期</p>}
    {p.start_at && p.end_at && <p>{when(p.start_at)} 至 {when(p.end_at)}</p>}
    {typeof p.estimated_minutes === 'number' && <p>預估 {p.estimated_minutes} 分鐘</p>}
    {typeof p.remaining_minutes === 'number' && <p>剩餘 {p.remaining_minutes} 分鐘</p>}
    {typeof p.minutes === 'number' && <p>安排 {p.minutes} 分鐘</p>}
    {!!p.replaces && <p>將替換 {p.replaces} 筆未來工作時段</p>}
    {p.blocks && <ul className="assistant-times">{p.blocks.map(block =>
      <li key={block.start_at}>{when(block.start_at)} 至 {when(block.end_at)}</li>)}</ul>}
    {p.note && <p className="meta">{p.note}</p>}
  </>
}

export function AssistantChat({ token, zone, name, refreshDashboard, initialMessage, focusTaskId, openJournal }: {
  token: string; zone: string; name: string; refreshDashboard: () => Promise<boolean>
  initialMessage?: string; focusTaskId?: string
  openJournal?: (suggestion: JournalSuggestion) => void
}) {
  const [turns, setTurns] = useState<Turn[] | null>(null)
  const [draft, setDraft] = useState(initialMessage ?? '')
  const [selectedTask, setSelectedTask] = useState(focusTaskId)
  const [retry, setRetry] = useState<Message | null>(null)
  const [sending, setSending] = useState<Message | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [limited,setLimited] = useState(false)
  const [retryAt,setRetryAt] = useState(0)
  const [now,setNow] = useState(Date.now)
  const remaining = Math.max(0,Math.ceil((retryAt-now)/1000))
  const lock = useRef(false)
  const editor = useRef<HTMLTextAreaElement>(null)
  const tail = useRef<HTMLDivElement>(null)
  const reload = useCallback(async () => {
    const latest = await api<Turn[]>(token,'/assistant/turns')
    setTurns(latest)
  },[token])
  useEffect(() => {
    let active = true
    void api<Turn[]>(token,'/assistant/turns').then(latest => { if (active) setTurns(latest) })
      .catch(err => { if (active) setError(errorMessage(err)) })
    return () => { active = false }
  },[token])
  useEffect(() => {
    if (turns?.length || sending) tail.current?.scrollIntoView({ block: 'nearest' })
  },[turns,sending])
  useEffect(() => {
    if (!remaining) return
    const timer = window.setTimeout(() => setNow(Date.now()),1000)
    return () => window.clearTimeout(timer)
  },[remaining,now])

  async function send(message: Message) {
    if (lock.current || Date.now()<retryAt) return
    lock.current = true
    setBusy(true)
    setSending(message)
    setError('')
    setLimited(false)
    setRetry(null)
    try {
      const turn = await api<Turn>(token,'/assistant/turns','POST',message)
      setTurns(current => [turn,...(current ?? []).filter(row => row.id !== turn.id)])
      if (turn.state === 'applied' || turn.state === 'cancelled') {
        const jobs = [reload()]
        if (turn.state === 'applied') jobs.push(refreshDashboard().then(() => undefined))
        await Promise.all(jobs).catch(() => setError('操作已收到。請重新讀取對話與行事曆以更新畫面。'))
      }
    } catch (err) {
      setError(errorMessage(err))
      setRetry(message)
      if (err instanceof ApiError && err.code === 'model_busy') {
        const time = Date.now()
        setNow(time);setLimited(true);setRetryAt(time+(err.retryAfter ?? 0)*1000)
      }
    } finally {
      setSending(null)
      setBusy(false)
      lock.current = false
    }
  }

  async function decide(turn: Turn, confirm: boolean) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const updated = await api<Turn>(token,'/assistant/turns/' + turn.id,'PUT',{confirm})
      setTurns(current => current?.map(row => row.id === updated.id ? updated : row) ?? [updated])
      if (updated.state === 'applied') await refreshDashboard()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
      lock.current = false
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft.trim() || lock.current || Date.now()<retryAt) return
    const message = { id: crypto.randomUUID(), message: draft.trim(), ...(selectedTask ? { focus_task_id:selectedTask } : {}) }
    setDraft('')
    setSelectedTask(undefined)
    void send(message)
  }

  function replan(title: string) {
    setDraft(`請重新安排「${title}」的剩餘工作。`)
    editor.current?.focus()
    window.setTimeout(() => editor.current?.setSelectionRange(editor.current.value.length,editor.current.value.length),0)
  }

  return <section aria-label="AI 助理">
    <h2>{name}</h2>
    <p className="meta">你送出的內容與回答所需的資料會傳給模型服務。待辦與排程變更會先顯示確認預覽。</p>
    {!turns && !error && <p role="status">載入對話中…</p>}
    {turns?.length === 0 && <p className="empty">你可以說「下週五交報告」或「如果星期六出去玩，作業會不會來不及？」</p>}
    <div className="assistant-thread" aria-label="對話歷史">
      {turns && [...turns].reverse().map(turn => <article key={turn.id} className="assistant-turn">
        <p className="assistant-user"><strong>你</strong><br />{turn.message}</p>
        <div className="panel assistant-reply">
          <strong>{name}</strong>
          <div className="assistant-markdown">
            <Markdown skipHtml disallowedElements={['img']}>{turn.reply}</Markdown>
          </div>
          {!!turn.tools.length && <ul className="assistant-tools">{turn.tools.map((info,index) =>
            <li key={index}>{tools[info.tool] ?? '工具'} · {info.summary}
              {info.assessment?.length ? <ul>{info.assessment.map((result,number) => <li key={number}>
                {result.title} · {result.note ?? (`剩餘 ${result.remaining_minutes} 分鐘，原缺口 ${result.baseline_missing} 分鐘，假設下缺口 ${result.missing_minutes} 分鐘`)}
                {result.affected_existing_blocks ? `，影響 ${result.affected_existing_blocks} 筆既有工作時段` : ''}
                {result.concentrated ? '，工作集中在一天' : ''}
              </li>)}</ul> : null}
            </li>)}</ul>}
          {turn.proposal && <div className="assistant-preview">
            <PreviewDetails proposal={turn.proposal} zone={zone} />
            {turn.state === 'pending' && <div className="actions">
              <button type="button" className="primary" disabled={busy} onClick={() => void decide(turn,true)}>確認套用</button>
              <button type="button" disabled={busy} onClick={() => void decide(turn,false)}>取消建議</button>
            </div>}
            {turn.state === 'applied' && <p role="status">
              {turn.outcome?.block_ids?.length ? `已安排 ${turn.outcome.block_ids.length} 筆工作時段` : '已套用建議'}
            </p>}
            {turn.state === 'cancelled' && <p>已取消建議</p>}
            {['plan','block_move','block_cancel'].includes(turn.proposal.kind) &&
              <button type="button" disabled={busy} onClick={() => replan(turn.proposal!.preview.title)}>重新安排</button>}
          </div>}
          {turn.journal_draft && openJournal && <div className="assistant-preview"><h4>日記草稿</h4>
            <p className="description">{turn.journal_draft.draft}</p>
            <button onClick={() => openJournal(turn.journal_draft!)}>帶入日記</button>
          </div>}
        </div>
      </article>)}
      {sending && <div role="status"><p className="assistant-user">{sending.message}</p><p>{name} 處理中…</p></div>}
      <div ref={tail} />
    </div>
    {error && <p role="alert" className="error">{error}</p>}
    {limited && <p className="meta">需要查看實際上限？ <a href="https://console.groq.com/settings/limits" target="_blank" rel="noreferrer">開啟 Groq 額度</a></p>}
    {retry && <div className="actions">
      <button disabled={busy || remaining>0} onClick={() => void send(retry)}>{remaining ? `${remaining} 秒後可重試` : '重試傳送'}</button>
      <button disabled={busy} onClick={() => { setDraft(retry.message);setSelectedTask(retry.focus_task_id); setRetry(null); editor.current?.focus() }}>編輯訊息</button>
    </div>}
    {error && <button disabled={busy} onClick={() => { setError(''); void reload().catch(err => setError(errorMessage(err))) }}>重新讀取對話</button>}
    <form className="form panel assistant-composer" onSubmit={submit}>
      <label>訊息<textarea ref={editor} required maxLength={1500} value={draft} onChange={e => setDraft(e.target.value)} /></label>
      {selectedTask && <p className="meta">已選定要改期的待辦。補上新時間或告訴助理你想怎麼排。</p>}
      <button type="submit" className="primary" disabled={busy || remaining>0 || !draft.trim()}>{busy ? '處理中…' : '傳送'}</button>
    </form>
  </section>
}


