// Caches only the static app shell. Gateway API calls (/phone/...) always go to the network and are never cached,
// so a phone never shows stale session state or replays a command.
const CACHE = "moguri-phone-shell-v1";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(["/", "/manifest.webmanifest", "/icon.svg"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/phone/")) return;
  event.respondWith(
    fetch(event.request).then((response) => {
      if (response.ok) { const copy = response.clone(); void caches.open(CACHE).then((cache) => cache.put(event.request, copy)); }
      return response;
    }).catch(() => caches.match(event.request).then((cached) => cached ?? caches.match("/"))),
  );
});

// Web Push from the phone gateway. The payload is metadata only ({ id, kind, sessionId, at }), so the text is fixed here.
const NOTICES = { "needs-input": "A session needs your input.", finished: "A session finished.", failed: "A session failed." };

self.addEventListener("push", (event) => {
  let notice = null;
  try { notice = event.data ? event.data.json() : null; } catch (error) { console.error("A push message could not be read.", error); }
  const body = notice && NOTICES[notice.kind];
  if (!body) return;
  event.waitUntil(self.registration.showNotification("Moguri", {
    body, tag: String(notice.id), icon: "/icon-192.png", badge: "/icon-192.png",
    data: { sessionId: typeof notice.sessionId === "string" ? notice.sessionId : null },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const sessionId = event.notification.data && event.notification.data.sessionId;
  const target = sessionId ? `/#session=${encodeURIComponent(sessionId)}` : "/";
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
    const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
    return open ? open.navigate(target).then((client) => (client ?? open).focus()) : self.clients.openWindow(target);
  }));
});
