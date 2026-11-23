/**
 * Notification display/click support only. Registration scope is
 * /plugin/notify-desk/: this worker does not control the root app, intercept
 * requests, cache pages, or receive push messages.
 */
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const sessionId = event.notification.data?.sessionId
  if (typeof sessionId !== 'string' || sessionId.trim() === '') return

  // Derive navigation only from our own origin and an encoded session id.
  // Notification data must never supply a destination URL.
  let appUrl
  try {
    appUrl = new URL('/', self.location.origin)
    appUrl.hash = `notify-desk-session=${encodeURIComponent(sessionId)}`
  } catch {
    return
  }

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of windows) {
      let clientUrl
      try {
        clientUrl = new URL(client.url)
      } catch {
        continue
      }
      if (clientUrl.origin !== appUrl.origin || clientUrl.pathname !== '/') continue
      try {
        await client.focus()
        client.postMessage({ type: 'notify-desk:open-session', sessionId })
        return
      } catch {
        // A window may have closed between discovery and focus. Try another.
      }
    }
    await self.clients.openWindow(appUrl.href)
  })())
})
