// No fetch interception or caching. A new match replaces older calls for its tournament.
// Existing subscribers can receive tests without closing every open dashboard.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()))

self.addEventListener('push', event => {
  let message
  try { message = event.data?.json() } catch { return }
  if (typeof message?.title !== 'string' || typeof message.body !== 'string') return
  const test = message.type === 'test'
  if (!test && (typeof message.tournamentId !== 'string' || !/^[\w-]{1,100}$/.test(message.tournamentId))) return
  const {title,body,tournamentId} = message
  const options = {
    body, icon:'/kickerboard-192.png', tag:test ? 'kickerboard-push-test' : 'kicker-'+tournamentId, renotify:true,
    data:test ? {type:'test'} : {tournamentId},
  }
  if (self.Notification?.maxActions > 0) options.actions = [{action:'dismiss', title:'Schließen'}]
  event.waitUntil(self.registration.showNotification(title,options))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  if (event.action === 'dismiss') return
  const test = event.notification.data?.type === 'test'
  const id = event.notification.data?.tournamentId
  if (!test && (typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id))) return
  const url = new URL(test ? '/' : '/#turnier/'+id,self.location.origin).href
  event.waitUntil((async()=>{
    const tabs = await self.clients.matchAll({type:'window',includeUncontrolled:true})
    const tournament = tabs.find(tab=>tab.url===url)
    if (tournament) return tournament.focus()
    return self.clients.openWindow(url)
  })())
})
