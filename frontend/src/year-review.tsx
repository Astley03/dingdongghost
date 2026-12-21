import { useEffect, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { api, errorMessage, localTime } from './data'
import { Ghost, moods } from './ghost'
import type { Mood } from './ghost'
import { Photo } from './journal'
import './year-review.css'

export const demoReviewUrl = '/?demo=review'
export const demoWorkspaceUrl = '/?demo=life'
const storyTitles = ['年度封面', '今年的努力成果', '這一年的心情', '值得收藏的生活片段', '明年繼續一起努力']
const moodKeys = Object.keys(moods) as Mood[]
const statistics = [
  ['completed_tasks', '完成待辦', '筆'], ['cancelled_tasks', '取消待辦', '筆'],
  ['postponements', '延期紀錄', '次'], ['created_events', '建立行程', '筆'],
  ['work_blocks', '記錄的工作時段', '段'], ['completed_blocks', '完成的工作時段', '段'],
  ['worked_minutes', '記錄的完成工時', '分鐘'],
] as const
type Stats = Record<(typeof statistics)[number][0], number>
type Narration = { source: 'ai' | 'fallback'; effort: string; mood: string }
export type GoalSummary = { id: string; target_year: number; title: string; progress: number; notes?: string }
type Memory = { id: string; day: string; excerpt: string; photo_paths: string[]; kind: 'journal' | 'completed_task' }
type Review = {
  year: number; display_name: string; stats: Stats; goals: GoalSummary[]; memories: Memory[]; narration: Narration
  mood: { journal_days: number; mood_days: number; distribution: Record<Mood, number>; changes: number
    most_recorded: Mood[]; timeline: {day: string; mood: Mood}[] }
}

export function GoalProgress({ goal }: { goal: GoalSummary }) {
  return <li className="review-goal">
    <div><strong>{goal.title}</strong><span>{goal.progress}%</span></div>
    <progress aria-label={goal.title + '進度'} max={100} value={goal.progress} />
    {goal.notes && <p className="meta">{goal.notes}</p>}
  </li>
}

export function DemoPhoto({ path }: { path: string }) {
  return <figure className="demo-photo">
    <img src={path} alt="合成的示範日記照片" loading="lazy" />
    <figcaption>示範照片</figcaption>
  </figure>
}

export function ReviewInvite({ owner, zone, open }: { owner: string; zone: string; open: () => void }) {
  const today = localTime(new Date(), zone).slice(0, 10)
  const key = 'dingdongghost.year-invite.' + owner + '.' + today.slice(0, 4)
  const [visible, setVisible] = useState(() => {
    const state = localStorage.getItem(key)
    return today.slice(5) >= '12-29' && state !== 'closed' && state !== today
  })
  function dismiss(choice: string) {
    localStorage.setItem(key, choice)
    setVisible(false)
  }
  return visible && <aside className="panel review-invite">
    <Ghost /><div><h3>準備好看看你的年度生活回顧了嗎？</h3>
      <div className="actions">
        <button className="primary" onClick={() => { dismiss('closed'); open() }}>開始回顧</button>
        <button onClick={() => dismiss(today)}>稍後查看</button>
        <button onClick={() => dismiss('closed')}>關閉邀請</button>
      </div>
    </div>
  </aside>
}

export function YearReview({ token = '', client, demo = false, initialYear, assistant = 'DingDong', onBack, onGoals }: {
  token?: string; client?: SupabaseClient; demo?: boolean; initialYear: number
  assistant?: string; onBack?: () => void; onGoals?: () => void
}) {
  const [year, setYear] = useState(initialYear)
  const [story, setStory] = useState(0)
  const [details, setDetails] = useState(demo)
  const [revision, setRevision] = useState(0)
  const [review, setReview] = useState<Review | null>(null)
  const [privateMood, setPrivateMood] = useState(true)
  const [exportPrivate, setExportPrivate] = useState(false)
  const [error, setError] = useState('')
  const [ai, setAi] = useState<{ year: number; text: Narration } | null>(null)
  const [aiLoading, setAiLoading] = useState(false)
  const [aiMessage, setAiMessage] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const base = demo ? '/demo/2026/review' : '/year-review/' + year

  useEffect(() => {
    const request = new AbortController()
    void api<Review>(token, base + (!demo && details ? '?memories=true' : ''), 'GET', undefined, request.signal)
      .then(data => { if (!request.signal.aborted) setReview(data) })
      .catch(issue => { if (!request.signal.aborted) setError(errorMessage(issue)) })
    return () => request.abort()
  }, [base, demo, details, revision, token])

  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [story])

  function move(target: number) {
    setStory(target)
    heading.current?.closest('.review-shell')?.scrollIntoView({ block: 'start' })
  }

  async function generateNarration() {
    setAiLoading(true)
    setAiMessage('')
    try {
      const text = await api<Narration>(token, base + '/narration', 'POST')
      setAi({ year, text })
      setAiMessage(text.source === 'ai' ? 'DingDong 旁白已更新。' : '目前使用內建旁白。')
    } catch {
      setAiMessage('目前使用內建旁白。')
    } finally {
      setAiLoading(false)
    }
  }

  function exportReview(data: Review) {
    const lines = [`${data.year} 貼心鬼年度回顧${demo ? '（示範資料）' : ''}`,
      ...statistics.map(([key, label, unit]) => `${label} ${data.stats[key]} ${unit}`)]
    if (exportPrivate) {
      if (privateMood) lines.push(`日記天數 ${data.mood.journal_days}`, ...moodKeys.map(
        mood => `${moods[mood]} ${data.mood.distribution[mood]} 天`))
      if (details) lines.push(...data.memories.filter(row => row.excerpt).map(row => `${row.day} ${row.excerpt}`))
    }
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }))
    const download = document.createElement('a')
    download.href = url
    download.download = `DingDongGhost-${data.year}${demo ? '-demo' : ''}.txt`
    download.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const current = review?.year === year ? review : null
  const voice = ai?.year === year ? ai.text : current?.narration
  const maxMood = Math.max(1, ...Object.values(current?.mood.distribution ?? {}))

  return <section className="review-shell" aria-label="年度回顧">
    <div className="review-toolbar">
      {onBack ? <button onClick={onBack}>關閉回顧</button> : <a className="review-link" href="/">回貼心鬼</a>}
      {demo ? <span className="demo-tag">示範資料</span> : <label className="review-year">回顧年份
        <input type="number" min={1900} max={initialYear} key={year} defaultValue={year} aria-label="回顧年份"
          onBlur={event => {
            const next = event.currentTarget.valueAsNumber
            if (!Number.isInteger(next) || next < 1900 || next > initialYear) {
              event.currentTarget.value = String(year)
              return
            }
            if (next !== year) { setDetails(false); setError(''); setAiMessage(''); setExportPrivate(false); setYear(next); move(0) }
          }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
      </label>}
    </div>
    {demo && <a className="review-text-link" href={demoWorkspaceUrl}>進入完整生活 Demo</a>}
    <div className="review-progress" aria-label={`第 ${story + 1} 頁，共 5 頁`}>
      {storyTitles.map((title, index) => <button key={title} aria-label={title}
        aria-current={story === index ? 'step' : undefined} onClick={() => move(index)} />)}
    </div>
    <article className={`review-card review-card-${story}`}>
      <h2 tabIndex={-1} ref={heading}>{story === 0 ? `${year}，我們一起走過的日子` : storyTitles[story]}</h2>
      {error ? <><p role="alert" className="error">{error}</p>
        <button onClick={() => { setError(''); setRevision(value => value + 1) }}>重試</button></>
        : !current ? <p role="status">正在整理年度紀錄…</p> : <>
        {story === 0 && <div className="review-cover">
          <div className="review-cover-ghost"><Ghost mood="joyful" /></div>
          <strong>{current.display_name}，年末好呀。</strong>
          <p>我是 {assistant}。陪你把這一年留下的日子，一頁一頁翻回來看。</p>
        </div>}
        {story === 1 && <>
          <dl className="review-stats">{statistics.map(([key, label, unit]) => <div key={key}>
            <dt>{label}</dt><dd>{current.stats[key]} <small>{unit}</small></dd>
          </div>)}</dl>
          <p className="review-caption">工作工時採用標為完成的時段所填分鐘。建立行程只代表已登記。</p>
          <p className="review-voice"><Ghost outline />{voice?.effort}</p>
          {!demo && <button disabled={aiLoading} onClick={() => void generateNarration()}>
            {aiLoading ? '正在編排旁白…' : '用 AI 編排小鬼旁白'}
          </button>}
          {aiMessage && <p role="status">{aiMessage}</p>}
        </>}
        {story === 2 && <>
          <label className="review-check"><input type="checkbox" checked={privateMood} onChange={event => setPrivateMood(event.currentTarget.checked)} />顯示心情紀錄</label>
          {privateMood && <>
            <p><strong>{current.mood.journal_days}</strong> 天有日記，其中 <strong>{current.mood.mood_days}</strong> 天記了心情。</p>
            {current.mood.mood_days > 0 && <>
              <div className="review-bars">{moodKeys.map(mood => <div className={`review-bar mood-${mood}`} key={mood}>
                <Ghost mood={mood} /><span>{moods[mood]}</span>
                <span className="review-bar-track"><span style={{ width: `${100 * current.mood.distribution[mood] / maxMood}%` }} /></span>
                <strong>{current.mood.distribution[mood]} 天</strong>
              </div>)}</div>
              <p>出現最多的是「{current.mood.most_recorded.map(mood => moods[mood]).join('、')}」。依記下的日期排列，心情變化 {current.mood.changes} 次。</p>
              <details className="review-timeline"><summary>查看按日期排列的心情</summary>
                <div>{current.mood.timeline.map(row => <span className={`mood-${row.mood}`} key={row.day}
                  title={row.day + ' ' + moods[row.mood]}><Ghost mood={row.mood} /><time>{row.day.slice(5)}</time><span className="sr-only">{moods[row.mood]}</span></span>)}</div>
              </details>
            </>}
            <p className="review-caption">空白日期保留為未知。</p>
            <p className="review-voice"><Ghost outline />{voice?.mood}</p>
          </>}
        </>}
        {story === 3 && <>
          <label className="review-check"><input type="checkbox" checked={details} onChange={event => { setError(''); setDetails(event.currentTarget.checked) }} />顯示日記、照片與完成紀錄</label>
          {details && (current.memories.length ? <ul className="review-memories">{current.memories.map(row =>
            <li key={row.id}><time>{row.day}{row.kind === 'completed_task' && ' · 完成待辦'}</time>{row.excerpt && <p>{row.excerpt}</p>}
              {row.photo_paths.length > 0 && <div className="review-photos">{row.photo_paths.map(path => demo
                ? <DemoPhoto path={path} key={path} />
                : client && <Photo client={client} path={path} key={path} />)}</div>}
            </li>)}</ul> : <p className="empty">還沒有可收藏的日記片段。</p>)}
        </>}
        {story === 4 && <>
          {[year, year + 1].map(group => <section key={group} className="review-goals">
            <h3>{group} 年目標</h3>
            {current.goals.some(goal => goal.target_year === group)
              ? <ul>{current.goals.filter(goal => goal.target_year === group).map(goal => <GoalProgress key={goal.id} goal={goal} />)}</ul>
              : <p className="empty">還沒有設定目標。</p>}
          </section>)}
          {onGoals && <button onClick={onGoals}>在年度目標寫下期許</button>}
          <div className="review-export">
            <label className="review-check"><input type="checkbox" checked={exportPrivate} onChange={event => setExportPrivate(event.currentTarget.checked)} />匯出時加入目前顯示的心情與文字片段</label>
            <button onClick={() => exportReview(current)}>匯出回顧文字</button>
          </div>
        </>}
      </>}
    </article>
    <div className="review-controls">
      <button disabled={story === 0} onClick={() => move(story - 1)}>上一頁</button>
      <span>{story + 1} / 5</span>
      <button className="primary" onClick={() => move(story === 4 ? 0 : story + 1)}>
        {story === 0 ? '開始回顧' : story === 4 ? '回到封面' : '下一頁'}
      </button>
    </div>
  </section>
}
