import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { FormEvent, ReactNode } from 'react'
import { displayTime, labels, localTime, taskStatus, toInstant } from './data'
import type { CalendarEvent, EventForm, Friend, Preferences, Task, TaskForm, WorkBlock } from './data'

export type Save = (path: string, method: string, body?: unknown) => Promise<boolean>

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>
}

export function PreferencesForm({ value, save, first }: { value: Preferences; save: Save; first: boolean }) {
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const weekdays = form.getAll('weekday').map(Number)
    await save('/me/preferences', 'PUT', {
      assistant_name: form.get('name'), theme: form.get('theme'), personality: form.get('personality'), timezone: form.get('zone'),
      routine_json: {
        sleep_at: form.get('sleep') || null, wake_at: form.get('wake') || null, notes: form.get('notes'),
        work_start: form.get('workStart'), work_end: form.get('workEnd'), work_weekdays: weekdays,
        focus_minutes: Number(form.get('focus')), break_minutes: Number(form.get('break')),
        daily_minutes: Number(form.get('daily')), buffer_minutes: Number(form.get('buffer')),
      },
    })
  }
  return <section className="panel">
    <h2>{first ? '設定你的助理' : '助理與作息'}</h2>
    <form onSubmit={submit} className="form">
      <label>助理名稱<input name="name" defaultValue={value.assistant_name} required maxLength={40} /></label>
      <div className="columns">
        <label>介面配色<select name="theme" defaultValue={value.theme}><option value="cream">奶油色</option><option value="lavender">淡紫色</option><option value="mint">薄荷綠</option></select></label>
        <label>助理語氣<select name="personality" defaultValue={value.personality}><option value="gentle">溫柔</option><option value="playful">幽默</option><option value="concise">簡潔</option></select></label>
      </div>
      <label>時區<select name="zone" defaultValue={value.timezone}>
        {Array.from(new Set(['Asia/Taipei', 'Asia/Tokyo', 'Asia/Hong_Kong', 'Europe/London', 'America/Los_Angeles', 'UTC', value.timezone])).map(zone =>
          <option key={zone} value={zone}>{zone === 'Asia/Taipei' ? '台北（Asia/Taipei）' : zone}</option>)}
      </select></label>
      <fieldset className="routine"><legend>基本作息（選填）</legend>
        <div className="columns">
          <label>起床時間<input name="wake" type="time" defaultValue={value.routine_json.wake_at ?? ''} /></label>
          <label>就寢時間<input name="sleep" type="time" defaultValue={value.routine_json.sleep_at ?? ''} /></label>
        </div>
        <label>作息備註<textarea name="notes" maxLength={500} defaultValue={value.routine_json.notes ?? ''} /></label>
      </fieldset>
      <details className="routine">
        <summary>智慧排程偏好</summary>
        <div className="columns">
          <label>偏好開始工作<input name="workStart" type="time" required defaultValue={value.routine_json.work_start ?? '09:00'} /></label>
          <label>偏好結束工作<input name="workEnd" type="time" required defaultValue={value.routine_json.work_end ?? '21:00'} /></label>
          <label>每段專注（分鐘）<input name="focus" type="number" required min="5" max="180" defaultValue={value.routine_json.focus_minutes ?? 50} /></label>
          <label>每段休息（分鐘）<input name="break" type="number" required min="0" max="120" defaultValue={value.routine_json.break_minutes ?? 10} /></label>
          <label>每日最多工作（分鐘）<input name="daily" type="number" required min="5" max="720" defaultValue={value.routine_json.daily_minutes ?? 240} /></label>
          <label>截止前緩衝（分鐘）<input name="buffer" type="number" required min="0" max="10080" defaultValue={value.routine_json.buffer_minutes ?? 60} /></label>
        </div>
        <fieldset className="routine"><legend>可工作日</legend><div className="weekday-options">
          {['一','二','三','四','五','六','日'].map((label,index) => <label key={label}>
            <input type="checkbox" name="weekday" value={index+1} defaultChecked={value.routine_json.work_weekdays?.includes(index+1) ?? true} />週{label}
          </label>)}
        </div></fieldset>
      </details>
      <button className="primary">{first ? '儲存並開始' : '儲存偏好'}</button>
    </form>
  </section>
}

export function taskBody(task: Task): TaskForm {
  const { title, description, due_at, priority, status, estimated_minutes, remaining_minutes } = task
  return { title, description, due_at, priority, status, estimated_minutes, remaining_minutes }
}

function eventBody(event: CalendarEvent): EventForm {
  const { title, description, start_at, end_at, status } = event
  return { title, description, start_at, end_at, status }
}

function RecordEditor({ task, event, kind, day, zone, save, close, prefill }: {
  task?: Task; event?: CalendarEvent; kind: 'tasks' | 'events'; day?: string; zone: string; save: Save; close: () => void
  prefill?: { title: string; description: string }
}) {
  const [requestId] = useState(() => crypto.randomUUID())
  const [error, setError] = useState('')
  const editor = useRef<HTMLFormElement>(null)
  const titleField = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (kind !== 'events') return
    editor.current?.scrollIntoView({block:'start'})
    titleField.current?.focus({preventScroll:true})
  },[kind])
  const record = task ?? event
  const text = (form: FormData, name: string) => String(form.get(name) ?? '')
  const preservedTime = (local: string, original?: string | null) =>
    original && localTime(original, zone) === local ? original : toInstant(local, zone)
  const minutes = (form: FormData, name: string) => text(form, name) === '' ? null : Number(text(form, name))

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError('')
    const form = new FormData(e.currentTarget)
    try {
      const shared = { title: text(form, 'title'), description: text(form, 'description') }
      const body: TaskForm | EventForm = kind === 'tasks' ? {
        ...shared, due_at: text(form, 'due') ? preservedTime(text(form, 'due'), task?.due_at) : null,
        priority: text(form, 'priority') as TaskForm['priority'], status: text(form, 'status') as TaskForm['status'],
        estimated_minutes: minutes(form, 'estimated'), remaining_minutes: minutes(form, 'remaining'),
      } : {
        ...shared, start_at: preservedTime(text(form, 'start'), event?.start_at), end_at: preservedTime(text(form, 'end'), event?.end_at),
        status: text(form, 'status') as EventForm['status'],
      }
      if ('start_at' in body && Date.parse(body.end_at) <= Date.parse(body.start_at)) throw new Error('結束時間必須晚於開始時間。')
      if (event && ((event.status !== body.status && body.status === 'cancelled') ||
        ('start_at' in body && (Date.parse(event.start_at) !== Date.parse(body.start_at) || Date.parse(event.end_at) !== Date.parse(body.end_at)))) &&
        !window.confirm('確定取消或改期？已受邀的好友會收到通知。')) return
      if (task && task.status !== body.status && body.status === 'cancelled' && !window.confirm('確定取消這項待辦？')) return
      if (await save(`/${kind}${record ? '/' + record.id : ''}`, record ? 'PUT' : 'POST', record ? body : { ...body, id: requestId })) close()
    } catch (err) {
      setError(err instanceof Error ? err.message : '請檢查輸入資料。')
    }
  }
  const type = kind === 'tasks' ? '待辦' : '行程'
  return <form onSubmit={submit} className="panel form editor" ref={editor}>
    <h3>{record ? '編輯' : '新增'}{type}</h3>
    {error && <p role="alert" className="error">{error}</p>}
    <label>標題<input ref={titleField} name="title" required maxLength={120} defaultValue={record?.title ?? prefill?.title} autoFocus={Boolean(task)} /></label>
    <label>備註<textarea name="description" maxLength={2000} defaultValue={record?.description ?? prefill?.description} /></label>
    {kind === 'tasks' ? <>
      <label>截止時間<input name="due" type="datetime-local" defaultValue={task?.due_at ? localTime(task.due_at, zone) : ''} /></label>
      <div className="columns">
        <label>優先程度<select name="priority" defaultValue={task?.priority ?? 'normal'}>
          <option value="low">低</option><option value="normal">一般</option><option value="high">高</option>
        </select></label>
        <label>狀態<select name="status" defaultValue={task?.status ?? 'planned'}>
          {['planned','completed','cancelled','postponed'].map(status => <option key={status} value={status}>{labels[status]}</option>)}
        </select></label>
        <label>預估分鐘<input name="estimated" type="number" min="0" max="100000" defaultValue={task?.estimated_minutes ?? ''} /></label>
        <label>剩餘分鐘<input name="remaining" type="number" min="0" max="100000" defaultValue={task?.remaining_minutes ?? ''} /></label>
      </div>
    </> : <>
      <label>開始時間<input name="start" type="datetime-local" required defaultValue={event ? localTime(event.start_at, zone) : day && day + 'T09:00'} /></label>
      <label>結束時間<input name="end" type="datetime-local" required defaultValue={event ? localTime(event.end_at, zone) : day && day + 'T10:00'} /></label>
      <label>狀態<select name="status" defaultValue={event?.status ?? 'planned'}><option value="planned">已規劃</option><option value="cancelled">已取消</option></select></label>
    </>}
    <div className="actions"><button className="primary">儲存{type}</button><button type="button" onClick={close}>關閉編輯</button></div>
  </form>
}

export function Tasks({ tasks, zone, save, initialNew, initialId, onReplan }: {
  tasks: Task[]; zone: string; save: Save; initialNew?: boolean; initialId?: string; onReplan?: (task: Task) => void
}) {
  const [editing, setEditing] = useState<string | null>(initialNew ? 'new' : initialId || null)
  const [sort, setSort] = useState('due')
  const current = tasks.find(task => task.id === editing)
  const priority = { high: 0, normal: 1, low: 2 }
  const ordered = sort === 'priority' ? [...tasks].sort((a, b) => priority[a.priority] - priority[b.priority]) : tasks
  return <section>
    <div className="section-heading"><h2>待辦</h2><button className="primary" onClick={() => setEditing('new')}>新增待辦</button></div>
    {editing && (current || editing === 'new') && <RecordEditor key={editing} task={current} kind="tasks" zone={zone} save={save} close={() => setEditing(null)} />}
    {!!tasks.length && <label className="sort">排序<select value={sort} onChange={e => setSort(e.target.value)}><option value="due">截止時間</option><option value="priority">優先程度</option></select></label>}
    {!tasks.length && <Empty>目前沒有待辦。</Empty>}
    <div className="list">{ordered.map(task => <article className="item" key={task.id}>
      <h3>{task.title}</h3>
      <p className="meta" data-state={taskStatus(task)}>{labels[taskStatus(task)]} · {labels[task.priority]}優先{task.due_at && ' · 截止 ' + displayTime(task.due_at, zone)}</p>
      {task.description && <p className="description">{task.description}</p>}
      {(task.estimated_minutes !== null || task.remaining_minutes !== null) && <p className="meta">預估 {task.estimated_minutes ?? '—'} 分鐘 · 剩餘 {task.remaining_minutes ?? '—'} 分鐘</p>}
      <div className="actions">
        {task.status !== 'cancelled' && <button onClick={() => void save('/tasks/' + task.id, 'PUT', {
          ...taskBody(task), status: task.status === 'completed' ? 'planned' : 'completed',
        })}>{task.status === 'completed' ? '重新開啟' : '標為完成'}</button>}
        <button onClick={() => setEditing(task.id)}>編輯</button>
        {onReplan && ['planned','postponed'].includes(task.status) && <button onClick={() => onReplan(task)}>請助理改期</button>}
        {task.status !== 'cancelled' && <button onClick={() => {
          if (window.confirm('確定取消這項待辦？')) void save('/tasks/' + task.id, 'PUT', { ...taskBody(task), status: 'cancelled' })
        }}>取消待辦</button>}
        <button className="danger" onClick={() => {
          if (window.confirm('確定永久刪除這項待辦？')) void save('/tasks/' + task.id, 'DELETE')
        }}>刪除</button>
      </div>
    </article>)}</div>
  </section>
}

export function addDays(day: string, count: number) {
  const date = new Date(day + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() + count)
  return date.toISOString().slice(0, 10)
}

export function occursOn(event: Pick<CalendarEvent, 'start_at' | 'end_at'>, day: string, zone: string) {
  const startDay = localTime(event.start_at, zone).slice(0, 10)
  const lastDay = localTime(new Date(Date.parse(event.end_at) - 1), zone).slice(0, 10)
  return startDay <= day && day <= lastDay
}

function Share({ event, friends, save }: { event: CalendarEvent; friends: Friend[]; save: Save }) {
  if (!friends.length || event.status !== 'planned' || Date.parse(event.start_at) <= Date.now()) return null
  return <form className="actions share" onSubmit={e => {
    e.preventDefault()
    const form = e.currentTarget
    const recipient_id = String(new FormData(form).get('friend'))
    void save('/events/' + event.id + '/invitations', 'POST', { recipient_id }).then(ok => { if (ok) form.reset() })
  }}>
    <label>邀請好友<select name="friend" required defaultValue=""><option value="">選擇好友</option>
      {friends.map(friend => <option key={friend.id} value={friend.id}>{friend.friend_code}</option>)}
    </select></label><button>送出邀請</button>
  </form>
}

export function Calendar({ events, tasks, workBlocks, zone, own, friends, save, initialNew, initialDay, initialId, prefill }: {
  events: CalendarEvent[]; tasks: Task[]; workBlocks: WorkBlock[]; zone: string; own: string; friends: Friend[]; save: Save; initialNew?: boolean
  initialDay?: string; initialId?: string
  prefill?: { title: string; description: string }
}) {
  const today = localTime(new Date(), zone).slice(0, 10)
  const startingEvent = events.find(event => event.id === initialId)
  const startingBlock = workBlocks.find(block => block.id === initialId)
  const startingTime = startingEvent?.start_at ?? startingBlock?.start_at
  const [day, setDay] = useState(initialDay || (startingTime ? localTime(startingTime,zone).slice(0,10) : today))
  const [mode, setMode] = useState<'month' | 'week'>('month')
  const [editing, setEditing] = useState<string | null>(initialNew ? 'new' : startingEvent?.owner_id === own ? startingEvent.id : null)
  const [editingTaskId, setEditingTaskId] = useState<string | null>(startingBlock?.task_id ?? null)
  const eventEditor = useRef<HTMLDivElement>(null)
  const monthStart = day.slice(0, 7) + '-01'
  const gridAnchor = mode === 'month' ? monthStart : day
  const gridStart = addDays(gridAnchor, -((new Date(gridAnchor + 'T00:00Z').getUTCDay() + 6) % 7))
  const days = Array.from({ length: mode === 'month' ? 42 : 7 }, (_, index) => addDays(gridStart, index))
  const shown = events.filter(event => occursOn(event, day, zone))
  const current = events.find(event => event.id === editing)
  const editingTask = tasks.find(task => task.id === editingTaskId)
  const tasksByDay = new Map<string, (Task & { due_at: string })[]>()
  for (const task of tasks) {
    if (!task.due_at) continue
    const dueDay = localTime(task.due_at, zone).slice(0, 10)
    const existing = tasksByDay.get(dueDay)
    const datedTask = { ...task, due_at: task.due_at }
    if (existing) existing.push(datedTask)
    else tasksByDay.set(dueDay, [datedTask])
  }
  const dueTasks = tasksByDay.get(day) ?? []
  const taskById = new Map(tasks.map(task => [task.id,task]))
  const visibleWork = workBlocks.filter(block => block.status !== 'cancelled' && taskById.has(block.task_id))
  const shownWork = visibleWork.filter(block => occursOn(block,day,zone))

  function selectDay(date: string, taskId: string | null = null) {
    setDay(date)
    setEditing(null)
    setEditingTaskId(taskId)
  }

  function move(direction: number) {
    if (mode === 'week') selectDay(addDays(day, direction * 7))
    else {
      const start = new Date(monthStart + 'T00:00Z')
      start.setUTCMonth(start.getUTCMonth() + direction)
      selectDay(start.toISOString().slice(0, 10))
    }
  }
  function addEvent() {
    // Mount before focusing so Safari recognizes the button tap as the user gesture.
    flushSync(() => {
      setEditingTaskId(null)
      setEditing('new')
    })
    const form = eventEditor.current?.querySelector('form')
    form?.querySelector<HTMLInputElement>('input[name="title"]')?.focus({preventScroll:true})
    form?.scrollIntoView({block:'start'})
  }
  return <section>
    <div className="section-heading"><h2>行事曆</h2><button className="primary" onClick={addEvent}>新增行程</button></div>
    <div className="panel calendar">
      <div className="section-heading"><h3>{day.slice(0, 4)} 年 {Number(day.slice(5, 7))} 月</h3>
        <div className="actions">
          <button aria-pressed={mode === 'month'} onClick={() => setMode('month')}>月</button>
          <button aria-pressed={mode === 'week'} onClick={() => setMode('week')}>週</button>
          <button onClick={() => selectDay(today)}>今天</button>
        </div>
      </div>
      <div className="calendar-nav"><button onClick={() => move(-1)}>上一{mode === 'month' ? '月' : '週'}</button><span>{zone}</span><button onClick={() => move(1)}>下一{mode === 'month' ? '月' : '週'}</button></div>
      <div className="calendar-grid">
        {['一','二','三','四','五','六','日'].map(label => <span className="weekday" key={label}>{label}</span>)}
        {days.map(date => {
          const count = events.filter(event => event.status !== 'cancelled' && occursOn(event, date, zone)).length
          const dayTasks = tasksByDay.get(date) ?? []
          const dayWork = visibleWork.filter(block => occursOn(block,date,zone))
          return <div key={date} className="calendar-cell">
            <button className={date.slice(0, 7) === day.slice(0, 7) ? 'calendar-day' : 'calendar-day outside'}
              aria-label={`${date}，${count} 項行程，${dayTasks.length} 項待辦`}
              aria-pressed={date === day} aria-current={date === today ? 'date' : undefined} onClick={() => selectDay(date)}>
              {Number(date.slice(8))}{count > 0 && <small>{count} 項行程</small>}
            </button>
            {dayTasks.map(task => <button className="calendar-task" data-status={taskStatus(task)} key={task.id}
              aria-label={`${date} 待辦：${task.title}，${labels[taskStatus(task)]}`} title={task.title}
              onClick={() => selectDay(date, task.id)}>
              <span aria-hidden="true">{task.status === 'completed' ? '✓' : '□'}</span> <span className="calendar-task-title">{task.title}</span>
            </button>)}
            {dayWork.map(block => {
              const title = taskById.get(block.task_id)?.title
              return <button className="calendar-task calendar-work" key={block.id} type="button"
                aria-label={`${date} 工作時段：${title}，${labels[block.status]}`} title={title}
                onClick={() => selectDay(date,block.task_id)}>
                <span aria-hidden="true">{block.status === 'completed' ? '✓' : '◷'}</span><span className="calendar-task-title">{title}</span>
              </button>
            })}
          </div>
        })}
      </div>
    </div>
    <div ref={eventEditor}>{editing && (current || editing === 'new') &&
      <RecordEditor key={editing + day} event={current} kind="events" day={day} zone={zone} save={save} close={() => setEditing(null)} prefill={prefill} />}
    </div>
    {editingTask && <RecordEditor key={editingTask.id} task={editingTask} kind="tasks" zone={zone} save={save} close={() => setEditingTaskId(null)} />}
    <h3 className="date-label">{day}</h3>
    {!shown.length && !dueTasks.length && !shownWork.length && <Empty>這天沒有行程、到期待辦或工作時段。</Empty>}
    <div className="list">{shownWork.map(block => <article className="item calendar-work-card" key={block.id}>
      <h3>{taskById.get(block.task_id)?.title}</h3>
      <p className="meta">工作時段 · {labels[block.status]} · {displayTime(block.start_at,zone)} 至 {displayTime(block.end_at,zone)}</p>
      {block.status === 'completed' && <p className="meta">已記錄 {block.worked_minutes} 分鐘</p>}
      <div className="actions"><button onClick={() => selectDay(day,block.task_id)}>開啟原待辦</button></div>
    </article>)}</div>
    <div className="list">{dueTasks.map(task => <article className="item calendar-task-card" key={task.id}>
      <h3>{task.title}</h3>
      <p className="meta" data-state={taskStatus(task)}>待辦 · {labels[taskStatus(task)]} · 截止 {displayTime(task.due_at, zone)}</p>
      {task.description && <p className="description">{task.description}</p>}
      <div className="actions">
        <button onClick={() => selectDay(day, task.id)}>編輯待辦</button>
        {task.status !== 'completed' && task.status !== 'cancelled' &&
          <button onClick={() => void save('/tasks/' + task.id, 'PUT', { ...taskBody(task), status: 'completed' })}>標為完成</button>}
        <button className="danger" onClick={() => {
          if (window.confirm('確定永久刪除這項待辦？')) void save('/tasks/' + task.id, 'DELETE')
        }}>刪除待辦</button>
      </div>
    </article>)}</div>
    <div className="list">{shown.map(event => <article className="item" key={event.id}>
      <h3>{event.title}</h3>
      <p className="meta">{displayTime(event.start_at, zone)} 至 {displayTime(event.end_at, zone)} · {event.owner_id !== own && '好友共享 · '}
        {event.status === 'planned' && Date.parse(event.end_at) < Date.now() ? '已結束' : labels[event.status]}</p>
      {event.description && <p className="description">{event.description}</p>}
      {event.owner_id === own && <>
        <div className="actions">
          <button onClick={() => { setEditingTaskId(null); setEditing(event.id) }}>編輯</button>
          {event.status === 'planned' && <button onClick={() => {
            if (window.confirm('確定取消這項行程？受邀好友會收到通知。'))
              void save('/events/' + event.id, 'PUT', { ...eventBody(event), status: 'cancelled' })
          }}>取消行程</button>}
          <button className="danger" onClick={() => {
            if (window.confirm('確定永久刪除這項行程？共享行程也會移除。'))
              void save('/events/' + event.id, 'DELETE')
          }}>刪除</button>
        </div>
        <Share event={event} friends={friends} save={save} />
      </>}
    </article>)}</div>
  </section>
}
