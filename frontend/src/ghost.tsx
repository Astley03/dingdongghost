export type Mood = 'joyful' | 'good' | 'neutral' | 'low' | 'tired'

export const moods: Record<Mood, string> = {
  joyful:'非常開心', good:'不錯', neutral:'普通', low:'低落', tired:'疲憊',
}

export function Ghost({ mood = 'good', outline = false }: { mood?: Mood; outline?: boolean }) {
  const mouths = {joyful:'M13 21q3 5 6 0z',good:'M13 21q3 4 6 0',neutral:'M13 22h6',low:'M13 23q3-4 6 0',tired:'M14 22q2-2 4 0'}
  return <svg className={outline ? 'ghost-outline' : 'mood-ghost'} viewBox="0 0 32 32" aria-hidden="true"
    fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 26V15a11 11 0 0 1 22 0v11c0 2-1.5 2.5-3 1.4l-2.5-1.7-3 2a4.2 4.2 0 0 1-5 0l-3-2L8 27.4C6.5 28.5 5 28 5 26Z"
      fill={outline ? 'none' : 'var(--mood-fill,var(--tint))'} />
    {mood === 'joyful' ? <path d="m10 14 3 2-3 2m12-4-3 2 3 2" />
      : mood === 'tired' ? <path d="m10 16 2 1 2-1m4 0 2 1 2-1M23 7h4l-4 4h4" />
      : <><circle cx="12" cy="16" r=".8" fill="currentColor" /><circle cx="20" cy="16" r=".8" fill="currentColor" /></>}
    <path d={mouths[mood]} />
  </svg>
}
