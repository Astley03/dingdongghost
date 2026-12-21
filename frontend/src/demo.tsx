import { useEffect, useState } from 'react'
import { api, displayTime, errorMessage, isOverdue } from './data'
import type { Activity, CalendarEvent, Task, WorkBlock } from './data'
import { Ghost, moods } from './ghost'
import type { Mood } from './ghost'
import { DemoPhoto, GoalProgress, YearReview, demoReviewUrl, demoWorkspaceUrl } from './year-review'
import type { GoalSummary } from './year-review'

const pages = { tasks: '待辦', events: '行事曆', journal: '日記', goals: '年度目標' } as const
type Page = keyof typeof pages
type FixtureTask = Task & { series_id: string | null }
type DemoData = {
  as_of: string; timezone: string; tasks: FixtureTask[]; events: CalendarEvent[]; work_blocks: (WorkBlock & { title: string })[]
  journal: {id: string; entry_date: string; mood: Mood | null; original_text: string; photo_paths: string[]}[]
  goals: GoalSummary[]
  series: {id: string; title: string; unit: string}[]
  activity: (Activity & {entity_id: string; details_json: {after?: {due_at?: string; remaining_minutes?: number | null}}})[]
}
const statusLabel = { planned: '已規劃', postponed: '已延期', completed: '已完成', cancelled: '已取消' } as const
const activityLabel: Record<string, string> = {
  insert: '建立', updated: '更新進度', completed: '完成', cancelled: '取消', postponed: '延期', rescheduled: '改期',
}

function DemoWorkspace() {
  const [data, setData] = useState<DemoData | null>(null)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [page, setPage] = useState<Page>('tasks')
  const [month, setMonth] = useState(6)
  const [day, setDay] = useState(19)
  const [task, setTask] = useState('')
  const [allTasks, setAllTasks] = useState(false)
  const monthKey = `2026-${String(month).padStart(2, '0')}`
  const dayKey = `${monthKey}-${String(day).padStart(2, '0')}`

  useEffect(() => {
    const controller = new AbortController()
    void api<DemoData>('', '/demo/2026/workspace', 'GET', undefined, controller.signal).then(result => {
      if (!controller.signal.aborted) setData(result)
    }).catch(issue => { if (!controller.signal.aborted) setError(errorMessage(issue)) })
    return () => controller.abort()
  }, [revision])

  function reset() {
    setPage('tasks'); setMonth(6); setDay(19); setTask(''); setAllTasks(false)
    setData(null); setError(''); setRevision(value => value + 1)
  }

  const dateOf = (value: string) => value.slice(0, 10)
  const dayCount = new Date(Date.UTC(2026, month, 0)).getUTCDate()
  const blanks = (new Date(`${monthKey}-01T00:00:00Z`).getUTCDay() + 6) % 7
  const tasks = data?.tasks.filter(row => allTasks || row.due_at?.startsWith(monthKey)) ?? []
  const events = data?.events.filter(row => dateOf(row.start_at) <= dayKey && dayKey <= dateOf(row.end_at)) ?? []
  const blocks = data?.work_blocks.filter(row => dateOf(row.start_at) === dayKey) ?? []
  const journal = data?.journal.find(row => row.entry_date === dayKey)

  return <main className="review-shell demo-workspace">
    <div className="review-toolbar">
      <a href="/" className="review-link">回貼心鬼</a>
      <span className="demo-tag">示範資料</span>
      <button onClick={reset}>重置展示</button>
    </div>
    <section className="review-card review-card-0 demo-intro">
      <h1>小晴的 2026 生活</h1>
      <p>唯讀展示 · 模擬日期 2026/12/21</p>
      <a href={demoReviewUrl} className="review-link review-primary-link">查看 2026 示範年度回顧</a>
    </section>
    <div className="demo-tabs" aria-label="展示頁面">{Object.entries(pages).map(([id, name]) =>
      <button key={id} aria-pressed={page === id} onClick={() => setPage(id as Page)}>{name}</button>)}</div>
    {error ? <p role="alert" className="error">{error}</p> : !data ? <p role="status">正在載入示範生活…</p> : <>
      {page !== 'goals' && <label className="demo-month">展示月份<select value={month}
        onChange={event => { setMonth(Number(event.currentTarget.value)); setDay(1); setTask('') }}>
        {Array.from({ length: 12 }, (_, index) => <option value={index + 1} key={index}>{index + 1} 月</option>)}
      </select></label>}
      {page === 'tasks' && <section className="panel demo-list">
        <div className="section-heading"><h2>待辦</h2>
          <button aria-pressed={allTasks} onClick={() => setAllTasks(value => !value)}>{allTasks ? '只看本月' : '顯示全年'}</button>
        </div>
        <ul>{tasks.map(row => <li key={row.id}>
          <button className="demo-item-button" aria-expanded={task === row.id}
            onClick={() => setTask(task === row.id ? '' : row.id)}><strong>{row.title}</strong><span>{statusLabel[row.status]}</span></button>
          <p className="meta">{row.due_at && displayTime(row.due_at, data.timezone)}
            {row.series_id && ' · 週期事項'}{isOverdue(row, Date.parse(data.as_of)) && ' · 逾期未完成'}</p>
          {task === row.id && <ol className="demo-history">{data.activity.filter(log => log.entity_id === row.id).map(log =>
            <li key={log.id}>{displayTime(log.occurred_at, data.timezone)} · {activityLabel[log.action]}
              {['postponed', 'rescheduled'].includes(log.action) && log.details_json.after?.due_at &&
                ` → ${displayTime(log.details_json.after.due_at, data.timezone)}`}
              {log.action === 'updated' && typeof log.details_json.after?.remaining_minutes === 'number' &&
                ` · 剩餘 ${log.details_json.after.remaining_minutes} 分鐘`}</li>)}</ol>}
        </li>)}</ul>
        <details><summary>查看 {data.series.length} 組週期事項</summary>
          <ul>{data.series.map(rule => <li key={rule.id}>{rule.title} · 每月</li>)}</ul>
        </details>
      </section>}
      {(page === 'events' || page === 'journal') && <>
        <section className="panel">
          <h2>{month} 月{pages[page]}</h2>
          <div className="demo-calendar">
            {['一','二','三','四','五','六','日'].map(label => <span key={label}>{label}</span>)}
            {Array.from({ length: blanks }, (_, index) => <i key={index} />)}
            {Array.from({ length: dayCount }, (_, index) => {
              const cell = `${monthKey}-${String(index + 1).padStart(2, '0')}`
              const entry = data.journal.find(row => row.entry_date === cell)
              const scheduled = data.events.some(row => dateOf(row.start_at) <= cell && cell <= dateOf(row.end_at)) ||
                data.work_blocks.some(row => dateOf(row.start_at) === cell) || data.tasks.some(row => row.due_at?.startsWith(cell))
              return <button type="button" key={cell} aria-pressed={day === index + 1}
                aria-label={cell + (page === 'journal' && entry?.mood ? ' ' + moods[entry.mood] : '')}
                onClick={() => setDay(index + 1)}>{index + 1}
                {page === 'journal' && entry?.mood && <span className={`mood-${entry.mood}`}><Ghost mood={entry.mood} /></span>}
                {page === 'events' && scheduled && <i className="demo-dot" />}
              </button>
            })}
          </div>
        </section>
        <section className="panel demo-list" aria-live="polite"><h3>{dayKey}</h3>
          {page === 'events' && <>
            {!events.length && !blocks.length && !data.tasks.some(row => row.due_at?.startsWith(dayKey)) && <p className="empty">沒有事項。</p>}
            <ul>{events.map(row => <li key={row.id}><strong>{row.title}</strong>
              <p className="meta">{displayTime(row.start_at, data.timezone)} ～ {displayTime(row.end_at, data.timezone)} · 預定行程</p></li>)}
              {blocks.map(row => <li key={row.id}><strong>{row.title}</strong>
                <p className="meta">{displayTime(row.start_at, data.timezone)} · {statusLabel[row.status]}
                  {row.status === 'completed' && ` · 工作 ${row.worked_minutes} 分鐘`}</p></li>)}
              {data.tasks.filter(row => row.due_at?.startsWith(dayKey)).map(row =>
                <li key={row.id}><strong>{row.title}</strong><p className="meta">待辦截止 · {statusLabel[row.status]}</p></li>)}</ul>
          </>}
          {page === 'journal' && (journal ? <div className="demo-journal">
            {journal.mood && <div className={`review-voice mood-${journal.mood}`}><Ghost mood={journal.mood} />{moods[journal.mood]}</div>}
            {journal.original_text && <p>{journal.original_text}</p>}
            {journal.photo_paths.map(path => <DemoPhoto key={path} path={path} />)}
          </div> : <p className="empty">這天沒有日記紀錄。</p>)}
        </section>
      </>}
      {page === 'goals' && <section className="panel review-goals">
        <h2>年度目標</h2>
        {[2026, 2027].map(year => <section key={year}><h3>{year} 年</h3>
          <ul>{data.goals.filter(row => row.target_year === year).map(row => <GoalProgress key={row.id} goal={row} />)}</ul>
        </section>)}
      </section>}
    </>}
  </main>
}

export function DemoApp({ mode }: { mode: string }) {
  return <div className="shell" data-theme="lavender">
    {mode === 'review' ? <main className="demo-review"><YearReview demo initialYear={2026} /></main> : <DemoWorkspace />}
  </div>
}

export function DemoLinks() {
  return <div className="demo-links">
    <a className="review-link" href={demoReviewUrl}>查看 2026 示範年度回顧</a>
    <a className="review-link" href={demoWorkspaceUrl}>開啟生活 Demo</a>
  </div>
}
