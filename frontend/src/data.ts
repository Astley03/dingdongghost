import { createClient } from '@supabase/supabase-js'

const { VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, VITE_API_URL } = import.meta.env
export const demoMode = new URLSearchParams(window.location.search).get('demo')
export const supabase = demoMode !== 'review' && demoMode !== 'life' && VITE_SUPABASE_URL && VITE_SUPABASE_PUBLISHABLE_KEY
  ? createClient(VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY)
  : null

export interface Profile { id: string; friend_code: string; display_name: string }
export interface Routine {
  sleep_at?: string | null
  wake_at?: string | null
  notes?: string
  work_start?: string
  work_end?: string
  work_weekdays?: number[]
  focus_minutes?: number
  break_minutes?: number
  daily_minutes?: number
  buffer_minutes?: number
}
export interface Preferences {
  assistant_name: string
  theme: 'cream' | 'lavender' | 'mint'
  personality: 'playful' | 'gentle' | 'concise'
  timezone: string
  routine_json: Routine
  onboarded: boolean
}
export interface TaskForm {
  title: string
  description: string
  due_at: string | null
  priority: 'low' | 'normal' | 'high'
  status: 'planned' | 'completed' | 'cancelled' | 'postponed'
  estimated_minutes: number | null
  remaining_minutes: number | null
}
export interface EventForm {
  title: string
  description: string
  start_at: string
  end_at: string
  status: 'planned' | 'cancelled'
}
export type Task = TaskForm & { id: string; owner_id: string }
export type CalendarEvent = EventForm & { id: string; owner_id: string }
export interface WorkBlock {
  id: string
  task_id: string
  start_at: string
  end_at: string
  status: 'planned' | 'completed' | 'cancelled'
  worked_minutes: number
}
type Direction = 'incoming' | 'outgoing'
export interface FriendRequest { id: string; friend_code: string; direction: Direction; status: 'pending' | 'accepted' | 'declined' }
export interface Friend { id: string; friend_code: string; display_name: string }
export interface Invitation {
  id: string
  event_id: string
  title: string | null
  start_at: string | null
  end_at: string | null
  expires_at: string
  friend_code: string
  direction: Direction
  status: 'pending' | 'accepted' | 'declined' | 'withdrawn' | 'left' | 'expired'
  conflict: boolean
}
export interface Notification { id: string; type: string; entity_id: string; created_at: string; read_at: string | null }
export interface Activity { id: string; entity_type: string; action: string; occurred_at: string }

export class ApiError extends Error {
  constructor(public code: string, message: string, public retryAfter?: number) { super(message) }
}

export async function api<T>(token: string, path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response
  const controller = new AbortController()
  const stop = () => controller.abort()
  if (signal?.aborted) stop()
  else signal?.addEventListener('abort',stop,{once:true})
  const timeout = window.setTimeout(stop,path.startsWith('/assistant/') ? 60000 : method === 'GET' ? 25000 : 45000)
  try {
    response = await fetch((VITE_API_URL || 'http://localhost:8000').replace(/\/$/, '') + path, {
      method,
      headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })
    if (!response.ok) {
      const payload = await response.json().catch(() => null)
      throw new ApiError(payload?.error?.code ?? 'unknown', payload?.error?.message ?? '伺服器未能完成操作。',
        Number.isFinite(payload?.error?.retry_after) ? payload.error.retry_after : undefined)
    }
    return response.status === 204 ? undefined as T : await response.json()
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError('network', method === 'GET' ? '連線失敗或逾時，請再試一次。' : '連線中斷，尚未確認是否儲存。內容已留在表單，可直接再試。')
  } finally {
    window.clearTimeout(timeout)
    signal?.removeEventListener('abort',stop)
  }
}

export async function loadDashboard(token: string, signal?: AbortSignal) {
  const get = <T,>(path: string) => api<T>(token,path,'GET',undefined,signal)
  const [profile, preferences, tasks, events, friends, friendRequests, invitations, notifications, activity, workBlocks] = await Promise.all([
    get<Profile>('/me/profile'), get<Preferences>('/me/preferences'),
    get<Task[]>('/tasks'), get<CalendarEvent[]>('/events'), get<Friend[]>('/friends'),
    get<FriendRequest[]>('/friends/requests'), get<Invitation[]>('/invitations'),
    get<Notification[]>('/notifications'), get<Activity[]>('/activity'),
    get<WorkBlock[]>('/work-blocks').catch(error => {
      if (error instanceof ApiError && error.code === 'assistant_schema_pending') return []
      throw error
    }),
  ])
  return { profile, preferences, tasks, events, friends, friendRequests, invitations, notifications, activity, workBlocks }
}

export type Dashboard = Awaited<ReturnType<typeof loadDashboard>>
export function isOverdue(task: Pick<Task, 'due_at' | 'status'>, now = Date.now()) {
  return Boolean(task.due_at && Date.parse(task.due_at) < now &&
    task.status !== 'completed' && task.status !== 'cancelled')
}

export function taskStatus(task: Task) {
  return isOverdue(task) ? 'overdue' : task.status
}
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : '操作失敗，請稍後再試。'
export const localTime = (value: string | Date, zone: string) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(value)).replace(' ', 'T')

export function toInstant(local: string, zone: string) {
  const target = Date.parse(local + 'Z')
  if (!Number.isFinite(target)) throw new Error('請輸入有效的日期時間。')
  let instant = target
  for (let attempt = 0; attempt < 4; attempt++) {
    const rendered = localTime(new Date(instant), zone)
    if (rendered === local) return new Date(instant).toISOString()
    instant += target - Date.parse(rendered + 'Z')
  }
  throw new Error('此時間在指定時區不存在，請選擇其他時間。')
}

export function displayTime(value: string, zone: string) {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: zone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(value))
}

export const labels: Record<string, string> = {
  overdue: '逾期未完成',
  planned: '已規劃', completed: '已完成', cancelled: '已取消', postponed: '已延期',
  pending: '待回覆', accepted: '已接受', declined: '已拒絕', withdrawn: '已撤回', left: '已退出', expired: '已逾期',
  low: '低', normal: '一般', high: '高',
  insert: '建立', update: '更新', updated: '更新', rescheduled: '改期', delete: '刪除', sent: '已送出',
  tasks: '待辦', events: '行程', friend_requests: '好友申請', event_invitations: '行程邀請',
  work_blocks: '工作時段',
  friend_request: '收到好友申請', friend_accepted: '好友申請已接受', friend_declined: '好友申請已拒絕',
  event_invitation: '收到共享行程邀請', event_accepted: '共享行程邀請已接受', event_declined: '共享行程邀請已拒絕',
  event_withdrawn: '共享行程邀請已撤回', event_left: '受邀者已退出行程', event_updated: '共享行程已更新', event_cancelled: '共享行程已取消或刪除',
}
