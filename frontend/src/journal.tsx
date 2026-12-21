import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { api, errorMessage, localTime } from './data'
import type { JournalSuggestion } from './assistant'
import { Ghost, moods } from './ghost'
import type { Mood } from './ghost'
import { addDays } from './planner'

interface Entry {
  id: string; entry_date: string; mood: Mood | null; original_text: string
  final_text: string; photo_paths: string[]; skipped: boolean
}
const empty = { mood: null, original_text: '', final_text: '', photo_paths: [], skipped: false } satisfies Omit<Entry, 'id' | 'entry_date'>
const extensions: Record<string,string> = {
  'image/jpeg':'jpg', 'image/png':'png', 'image/webp':'webp', 'image/heic':'heic', 'image/heif':'heif',
}

export function Photo({ client, path }: { client: SupabaseClient; path: string }) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    let objectUrl = ''
    const abort = new AbortController()
    void client.storage.from('journal-photos').download(path,{}, { signal:abort.signal }).then(({ data,error }) => {
      if (!active) return
      if (error || !data) { setFailed(true); return }
      objectUrl = URL.createObjectURL(data)
      setUrl(objectUrl)
    }).catch(() => { if (active) setFailed(true) })
    return () => {
      active = false
      abort.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  },[client,path])
  return url ? <img className="journal-photo" alt="日記照片" src={url} onError={() => setFailed(true)} />
    : <span className="meta">{failed ? '照片暫時無法顯示' : '照片載入中…'}</span>
}

export function Journal({ token, client, owner, zone, initialDay, suggestion }: {
  token: string; client: SupabaseClient; owner: string; zone: string; initialDay?: string; suggestion?: JournalSuggestion
}) {
  const today = localTime(new Date(),zone).slice(0,10)
  const [day,setDay] = useState(initialDay || today)
  const [entries,setEntries] = useState<Entry[] | null>(null)
  const [draft,setDraft] = useState<Omit<Entry,'id'|'entry_date'>>(empty)
  const [files,setFiles] = useState<File[]>([])
  const [aiDraft,setAiDraft] = useState('')
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [notice,setNotice] = useState('')
  const [revision,setRevision] = useState(0)
  const [carry,setCarry] = useState(suggestion)
  const [expanded,setExpanded] = useState(false)
  const month = day.slice(0,7)
  const end = new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10)
  const stored = entries?.find(entry => entry.entry_date === day)
  const first = month + '-01'
  const weekday = (new Date(first + 'T00:00Z').getUTCDay()+6)%7
  const days = Array.from({length:Number(end.slice(8))},(_,index) => addDays(first,index))

  useEffect(() => {
    const controller = { active:true }
    void api<Entry[]>(token,`/journal?start=${month}-01&end=${end}`).then(rows => {
      if (!controller.active) return
      setEntries(rows)
    }).catch(err => { if (controller.active) setError(errorMessage(err)) })
    return () => { controller.active = false }
  },[token,month,end,revision])

  useEffect(() => {
    setDraft(stored ? {
      mood:stored.mood, original_text:stored.original_text, final_text:stored.final_text,
      photo_paths:stored.photo_paths, skipped:stored.skipped,
    } : empty)
  },[stored,day])

  function choose(next: string) {
    if (!next || next === day) return
    if (next.slice(0,7) !== month) setEntries(null)
    setDay(next); setFiles([]); setAiDraft(''); setNotice(''); setError(''); setExpanded(false)
  }

  function moveMonth(offset: number) {
    const value = new Date(first+'T00:00Z')
    value.setUTCMonth(value.getUTCMonth()+offset)
    choose(value.toISOString().slice(0,10))
  }

  async function persist(action: 'save' | 'skip' | 'delete') {
    setBusy(true); setError(''); setNotice('')
    const uploaded: string[] = []
    let writeRequested = false
    try {
      if (action === 'delete') {
        await api(token,'/journal/' + day,'DELETE')
      } else {
        if (action === 'save' && draft.photo_paths.length + files.length > 8) throw new Error('每篇最多八張照片。')
        for (const file of action === 'save' ? files : []) {
          const type = file.type.toLowerCase()
          const extension = extensions[type]
          if (!extension || file.size > 8 * 1024 * 1024 || !file.size) throw new Error('每張照片最多 8 MB，請選 JPG、PNG、WebP、HEIC 或 HEIF。')
          const path = owner + '/' + crypto.randomUUID() + '.' + extension
          const { error: uploadError } = await client.storage.from('journal-photos').upload(path,file,{ contentType:type,cacheControl:'0' })
          if (uploadError) throw new Error('照片上傳失敗，請確認連線後重試。')
          uploaded.push(path)
        }
        writeRequested = true
        await api(token,'/journal/' + day,'PUT',action === 'skip' ? { ...empty,skipped:true } : {
          ...draft, skipped:false, photo_paths:[...draft.photo_paths,...uploaded],
        })
      }
      const removed = (stored?.photo_paths ?? []).filter(path => action !== 'save' || !draft.photo_paths.includes(path))
      setFiles([]); setAiDraft(''); setNotice(action === 'delete' ? '日記已刪除。' : action === 'skip' ? '已略過這一天。' : '日記已儲存。')
      setRevision(value => value+1)
      if (removed.length) {
        const { error: removeError } = await client.storage.from('journal-photos').remove(removed)
        if (removeError) setError('日記已更新，部分私人照片檔案未能清除。')
      }
    } catch (err) {
      if (!writeRequested && uploaded.length) await client.storage.from('journal-photos').remove(uploaded).catch(() => undefined)
      setError(errorMessage(err))
    } finally { setBusy(false) }
  }

  async function polish() {
    if (!draft.original_text.trim() || !window.confirm('將目前的日記原文送至 Groq 整理？')) return
    setBusy(true); setError(''); setAiDraft('')
    try {
      const result = await api<{ text: string }>(token,'/journal-draft','POST',{ text:draft.original_text })
      setAiDraft(result.text)
    } catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }

  return <section aria-label="日記">
    <h2>生活日記</h2>
    {error && <p className="error" role="alert">{error} {!entries && <button onClick={() => {setError('');setRevision(value => value+1)}}>重新讀取</button>}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    <fieldset className="workspace" disabled={busy}>
      <section className="panel mood-calendar" aria-label="心情月曆">
        <div className="section-heading">
          <button type="button" aria-label="上個月" onClick={() => moveMonth(-1)}>‹</button>
          <h3>{month.slice(0,4)} 年 {Number(month.slice(5))} 月</h3>
          <button type="button" aria-label="下個月" onClick={() => moveMonth(1)}>›</button>
        </div>
        <div className="mood-grid">
          {['一','二','三','四','五','六','日'].map(label => <span key={label} className="meta">{label}</span>)}
          {Array.from({length:weekday},(_,index) => <span key={'blank'+index} />)}
          {days.map(date => {
            const value = entries?.find(entry => entry.entry_date === date)
            return <button type="button" key={date} aria-pressed={date === day} aria-current={date === today ? 'date' : undefined}
              aria-label={date+(value?.mood ? '，'+moods[value.mood] : '')} data-mood={value?.mood ?? undefined}
              onClick={() => choose(date)}>
              <span>{Number(date.slice(8))}</span>
              {value?.mood ? <Ghost mood={value.mood} /> : value && !value.skipped ? <span className="journal-dot" /> : null}
            </button>
          })}
        </div>
        <label className="date-jump">跳到日期<input aria-label="日記日期" type="date" value={day} onChange={event => choose(event.target.value)} /></label>
        {!entries && !error && <p role="status">讀取日記中…</p>}
      </section>
      {entries && <form className="panel form" onSubmit={event => {event.preventDefault();void persist('save')}}>
        <h3>{Number(day.slice(5,7))} 月 {Number(day.slice(8))} 日的心情</h3>
        {carry && <div className="panel">
          <h3>從助理帶入的草稿</h3><p className="description">{carry.draft}</p>
          <button type="button" onClick={() => {
            if ((draft.original_text || draft.final_text) && !window.confirm('使用助理帶入的原文與草稿取代目前編輯中的文字？')) return
            setDraft({...draft,original_text:carry.original,final_text:carry.draft});setCarry(undefined);setExpanded(true)
          }}>採用這份草稿</button>
        </div>}
        <div className="mood-picker" role="group" aria-label="心情">{(Object.keys(moods) as Mood[]).map(value =>
          <button key={value} type="button" aria-pressed={draft.mood === value} data-mood={value}
            onClick={() => setDraft({...draft,mood:draft.mood === value ? null : value})}>
            <Ghost mood={value} /><span>{moods[value]}</span>
          </button>)}</div>
        <details className="journal-more" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
          <summary>{stored?.original_text || stored?.photo_paths.length ? '查看或編輯文字與照片' : '加一點文字或照片（選填）'}</summary>
          <div className="form">
        <label>日記原文<textarea maxLength={10000} value={draft.original_text}
          onChange={event => {setDraft({...draft,original_text:event.target.value});setAiDraft('')}} /></label>
        <label>照片（最多 8 張）<input key={files.length ? 'selected' : 'clear'} type="file" accept={Object.keys(extensions).join(',')} multiple
          onChange={event => setFiles(Array.from(event.target.files ?? []).slice(0,8))} /></label>
        {files.length > 0 && <p className="meta">已選 {files.length} 張照片，儲存時上傳。</p>}
        {draft.photo_paths.length > 0 && <div className="journal-photos">{draft.photo_paths.map(path => <div key={path}>
          <Photo client={client} path={path} />
          <button type="button" onClick={() => setDraft({...draft,photo_paths:draft.photo_paths.filter(value => value !== path)})}>移除照片</button>
        </div>)}</div>}
        <button type="button" disabled={!draft.original_text.trim()} onClick={() => void polish()}>請助理整理原文</button>
        {aiDraft && <div className="panel"><h3>助理草稿</h3><p className="description">{aiDraft}</p><div className="actions">
          <button type="button" onClick={() => {setDraft({...draft,final_text:aiDraft});setAiDraft('')}}>採用整理版</button>
          <button type="button" onClick={() => setAiDraft('')}>保留原文</button>
        </div></div>}
        {draft.final_text && <label>整理版<textarea maxLength={10000} value={draft.final_text}
          onChange={event => setDraft({...draft,final_text:event.target.value})} /></label>}
          </div>
        </details>
        <div className="actions">
          <button className="primary" disabled={!draft.mood && !draft.original_text.trim() && !draft.final_text.trim() && !draft.photo_paths.length && !files.length}>儲存日記</button>
          {!stored && <button type="button" onClick={() => void persist('skip')}>略過這一天</button>}
          {stored && <button type="button" className="danger" onClick={() => {if (window.confirm('確定刪除這一天的記錄？')) void persist('delete')}}>刪除日記</button>}
        </div>
      </form>}
    </fieldset>
  </section>
}
