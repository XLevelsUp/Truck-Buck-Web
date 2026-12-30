/**
 * Service worker: the offline page and alerts. It keeps only the offline page
 * on the phone: no bookings, no replies from the server, nothing personal.
 */
const CACHE = "truckbuck-offline-1";
const OFFLINE = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add(OFFLINE)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(async () => (await caches.match(OFFLINE)) ?? Response.error()),
  );
});

/** Only pages of this portal: "/bookings/TB-BK-000001", never "//other.site". */
function pageOf(link) {
  return typeof link === "string" && /^\/[a-zA-Z0-9/_-]*$/.test(link) && !link.startsWith("//")
    ? link
    : "/";
}

self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data?.json() ?? {};
  } catch {
    // Not ours: show the plain alert below.
  }
  const title = String(message.title ?? "Truck Buck");
  const body = String(message.body ?? "Open Truck Buck to see what is new.");
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icon-192.png",
      // The same alert sent twice replaces itself.
      tag: `${title}:${body}`,
      data: { link: pageOf(message.link) },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(pageOf(event.notification.data?.link), self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (windows) => {
      const open = windows[0];
      if (!open) return self.clients.openWindow(url);
      await open.focus();
      return open.navigate(url);
    }),
  );
});
