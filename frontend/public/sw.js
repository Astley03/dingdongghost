const offlineCache = 'dingdongghost-offline-v1'

self.addEventListener('install', event => {
  event.waitUntil(caches.open(offlineCache).then(cache => cache.addAll(['/offline.html', '/ghost.svg'])))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('dingdongghost-offline-') && key !== offlineCache) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  if (url.pathname === '/ghost.svg') {
    event.respondWith(caches.open(offlineCache).then(async cache => await cache.match('/ghost.svg') || fetch(request)))
  } else if (request.mode === 'navigate' && url.pathname === '/') {
    event.respondWith(fetch(request).catch(async () => {
      const cache = await caches.open(offlineCache)
      return await cache.match('/offline.html') || Response.error()
    }))
  }
})

self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let payload = {}
    try { payload = event.data?.json() || {} } catch { /* Use the standard reminder. */ }
    let url = '/'
    try {
      const target = new URL(payload.url || '/',self.location.origin)
      if (target.origin === self.location.origin && target.pathname === '/') url = target.pathname + target.search
    } catch { /* Use the application home page. */ }
    await self.registration.showNotification('貼心鬼',{
      body:'你有一則新提醒。',icon:'/icon-192.png',
      tag:typeof payload.tag === 'string' ? payload.tag : 'dingdongghost',
      data:{url},
    })
  })())
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil((async () => {
    const url = event.notification.data?.url || '/'
    for (const client of await self.clients.matchAll({type:'window',includeUncontrolled:true})) {
      if (new URL(client.url).origin !== self.location.origin) continue
      await client.focus()
      client.postMessage({url})
      return
    }
    await self.clients.openWindow(url)
  })())
})
