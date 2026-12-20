import { useEffect, useRef, useState } from 'react'
import { displayTime, isOverdue, localTime } from './data'
import type { Dashboard, Task } from './data'
import { addDays, occursOn, taskBody } from './planner'
import type { Save } from './planner'

export function Home({ data, zone, save, openCalendar, openTasks, openAssistant, newEvent }: {
  data: Dashboard; zone: string; save: Save
  openCalendar: (day: string, item?: string) => void
  openTasks: (id?: string, fresh?: boolean) => void
  openAssistant: (message: string, taskId?: string) => void
  newEvent: () => void
}) {
  const today = localTime(new Date(), zone).slice(0, 10)
  const [message, setMessage] = useState('')
  const [selected, setSelected] = useState('')
  const details = useRef<HTMLDivElement>(null)
  const todaysTasks = data.tasks.filter(task => task.due_at && task.status !== 'cancelled' && localTime(task.due_at,zone).slice(0,10) === today)
  const overdue = data.tasks.filter(task => isOverdue(task) && !todaysTasks.includes(task)).length
  const blocks = data.workBlocks.filter(block => block.status !== 'cancelled')
  const activeEvents = data.events.filter(event => event.status !== 'cancelled')
  const timeItems = [
    ...activeEvents.map(event => ({ ...event, tag: event.owner_id === data.profile.id ? '' : '好友共享' })),
    ...blocks.map(block => ({ ...block, title: data.tasks.find(task => task.id === block.task_id)?.title ?? '工作時段', tag: '工作時段' })),
  ].sort((a,b) => Date.parse(a.start_at)-Date.parse(b.start_at))
  const timeline = timeItems.filter(event => occursOn(event,today,zone))
  const selectedEvents = selected ? timeItems.filter(event => occursOn(event,selected,zone)) : []
  const selectedTasks = selected ? data.tasks.filter(task => task.due_at && task.status !== 'cancelled' &&
    localTime(task.due_at,zone).slice(0,10) === selected) : []
  useEffect(() => {
    if (selected) details.current?.scrollIntoView({block:'nearest'})
  },[selected])
  const first = today.slice(0,7) + '-01'
  const firstWeekday = (new Date(first + 'T00:00Z').getUTCDay() + 6) % 7
  const monthDays = Array.from({ length: 31 },(_,index) => addDays(first,index)).filter(day => day.startsWith(first.slice(0,7)))
  const taskDays = new Set(data.tasks.filter(task => task.due_at && task.status !== 'cancelled').map(task => localTime(task.due_at!,zone).slice(0,10)))

  function toggle(task: Task) {
    return save('/tasks/' + task.id,'PUT',{ ...taskBody(task), status: task.status === 'completed' ? 'planned' : 'completed' })
  }

  return <section className="today-screen" aria-label="首頁">
    <div className="home-greeting">
      <div><h2>嗨，{data.profile.display_name}！</h2><p className="meta">{today} · {data.preferences.assistant_name}</p></div>
      <img src="/ghost.svg" className="home-ghost" width="55" height="55" alt="" />
    </div>
    <form className="panel quick-chat" onSubmit={event => {
      event.preventDefault()
      if (message.trim()) openAssistant(message.trim())
    }}>
      <label htmlFor="quick-message">今天有什麼要安排的嗎？</label>
      <div className="quick-chat-input">
        <input id="quick-message" placeholder="例如：明天下午兩點要開會" maxLength={1500} value={message} onChange={event => setMessage(event.target.value)} />
        <button className="primary" disabled={!message.trim()}>送出</button>
      </div>
    </form>
    <div className="today-columns">
      <section className="panel today-card">
        <h3>今日待辦</h3>
        {todaysTasks.length === 0 && <p className="empty">今天沒有到期待辦。</p>}
        {todaysTasks.slice(0,2).map(task => <div key={task.id} className="today-task">
          <input aria-label={'完成 ' + task.title} type="checkbox" checked={task.status === 'completed'} onChange={() => void toggle(task)} />
          <button data-completed={task.status === 'completed'} onClick={() => openTasks(task.id)}>{task.title}</button>
          {isOverdue(task) && <span className="mini-flag" aria-label="逾期未完成">逾期</span>}
        </div>)}
        <div className="today-links">
          <button onClick={() => openTasks()}>{todaysTasks.length > 2 ? `還有 ${todaysTasks.length-2} 件` : '查看待辦'}</button>
          <button onClick={() => openTasks(undefined,true)} aria-label="新增待辦">＋</button>
        </div>
        {overdue > 0 && <button className="overdue-hint" onClick={() => openTasks()}>{overdue} 件其他逾期待辦</button>}
      </section>
      <section className="panel today-card">
        <h3>今日行程</h3>
        {timeline.length === 0 && <p className="empty">今天還沒有安排。</p>}
        {timeline.slice(0,2).map(event => <button className="today-event" key={event.id} onClick={() => openCalendar(today,event.id)}>
          <time>{localTime(event.start_at,zone).slice(11)}</time> <span>{event.title}</span>
          <span className="sr-only"> {event.tag} {displayTime(event.start_at,zone)}</span>
        </button>)}
        <div className="today-links">
          <button onClick={() => openCalendar(today)}>{timeline.length > 2 ? `還有 ${timeline.length-2} 項` : '查看日曆'}</button>
          <button onClick={newEvent} aria-label="新增行程">＋</button>
        </div>
      </section>
    </div>
    <section className="panel mini-month" aria-label="本月迷你月曆">
      <h3>{Number(today.slice(5,7))} 月</h3>
      <div className="mini-grid">
        {['一','二','三','四','五','六','日'].map(label => <span className="meta" key={label}>{label}</span>)}
        {Array.from({length:firstWeekday},(_,i) => <span key={'empty-'+i} />)}
        {monthDays.map(day => {
          const hasItems = taskDays.has(day) || activeEvents.some(event => occursOn(event,day,zone)) || blocks.some(block => occursOn(block,day,zone))
          return <button key={day} aria-current={day === today ? 'date' : undefined} aria-pressed={day === selected}
            data-items={hasItems} aria-label={day + (hasItems ? '，有事項' : '')}
            onClick={() => setSelected(day)}>{Number(day.slice(8))}</button>
        })}
      </div>
      {selected && <div className="home-day-details" ref={details} aria-live="polite">
        <h4>{Number(selected.slice(5,7))} 月 {Number(selected.slice(8))} 日的事項</h4>
        {!selectedEvents.length && !selectedTasks.length && <p className="empty">這天沒有安排。</p>}
        {selectedEvents.map(item => <button className="home-day-row" key={item.id} onClick={() => openCalendar(selected,item.id)}>
          <span>{localTime(item.start_at,zone).slice(11)} · {item.tag || '行程'}</span><strong>{item.title}</strong>
        </button>)}
        {selectedTasks.map(task => <button className="home-day-row" key={task.id} onClick={() => openTasks(task.id)}>
          <span>{localTime(task.due_at!,zone).slice(11)} · {task.status === 'completed' ? '已完成' : '待辦截止'}</span><strong>{task.title}</strong>
        </button>)}
        <button onClick={() => openCalendar(selected)}>開啟完整行事曆</button>
      </div>}
    </section>
  </section>
}
