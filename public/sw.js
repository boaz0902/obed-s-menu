const CACHE_NAME = "obeds-menu-v1";
const APP_SHELL = [
  "/",
  "/manifest.webmanifest",
  "/admin-manifest.webmanifest",
  "/icons/obed-menu.svg",
  "/icons/obed-menu-180.png",
  "/icons/obed-menu-192.png",
  "/icons/obed-menu-512.png",
  "/icons/obed-admin-180.png",
  "/icons/obed-admin-192.png",
  "/icons/obed-admin-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(Promise.all([
    caches.keys().then((keys) => Promise.all(
      keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)),
    )),
    self.clients.claim(),
  ]));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/rest/") || url.pathname.startsWith("/auth/") || url.pathname.startsWith("/functions/")) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () =>
      (await caches.match("/")) || Response.error(),
    ));
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request).then((response) => {
      if (response.ok && url.pathname.startsWith("/assets/")) {
        const copy = response.clone();
        void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
      }
      return response;
    })),
  );
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data?.text() ?? "" };
  }
  const title = typeof payload.title === "string" ? payload.title : "Obed's Menu";
  const options = {
    body: typeof payload.body === "string" ? payload.body : "A new order needs your attention.",
    icon: "/icons/obed-menu.svg",
    badge: "/icons/obed-menu.svg",
    tag: typeof payload.tag === "string" ? payload.tag : "obeds-menu-order",
    data: { url: typeof payload.url === "string" ? payload.url : "/admin/orders" },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url ?? "/admin/orders", self.location.origin);
  const safeTarget = target.origin === self.location.origin ? target.href : `${self.location.origin}/admin/orders`;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if ("focus" in client) {
        await client.navigate(safeTarget);
        return client.focus();
      }
    }
    return self.clients.openWindow(safeTarget);
  })());
});
