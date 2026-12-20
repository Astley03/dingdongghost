import { useEffect, useState } from 'react'

interface InstallPrompt extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let installPrompt: InstallPrompt | undefined
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault()
  installPrompt = event as InstallPrompt
  window.dispatchEvent(new Event('installavailable'))
})

export function InstallGuide() {
  const [available, setAvailable] = useState(Boolean(installPrompt))
  const [status, setStatus] = useState('')
  useEffect(() => {
    const update = () => setAvailable(Boolean(installPrompt))
    window.addEventListener('installavailable', update)
    return () => window.removeEventListener('installavailable', update)
  }, [])
  if (window.matchMedia('(display-mode: standalone)').matches || 'standalone' in navigator && navigator.standalone) return null
  return <section className="panel install-guide">
    <h3>把貼心鬼加到主畫面</h3>
    {available && <button onClick={async () => {
      const prompt = installPrompt
      installPrompt = undefined
      setAvailable(false)
      if (!prompt) return
      try {
        const choice = await prompt.prompt()
        if (choice.outcome === 'accepted') setStatus('已接受安裝，請從主畫面開啟貼心鬼。')
      } catch {
        setStatus('請從瀏覽器選單安裝。')
      }
    }}>安裝貼心鬼</button>}
    <p><strong>iPhone</strong> 在 Safari 點「分享」→「加入主畫面」。若有「以網頁 App 開啟」，請開啟後點「加入」。</p>
    <p><strong>Android</strong> 在 Chrome 選單點「安裝應用程式」或「加到主畫面」。</p>
    {status && <p role="status">{status}</p>}
  </section>
}

export function OfflineNotice() {
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return online ? null : <p className="warning connection-status" role="status">目前離線。重新連線後請確認資料是否已儲存。</p>
}
