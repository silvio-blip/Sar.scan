// Sar scan PWA: rede primeiro (nunca servir app velha), cache só de apoio.
const CACHE = "sar-scan-v6-offline";
const TILE_CACHE = "sar-map-tiles-v1";
self.addEventListener("install", (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["/manifest.webmanifest","/assets/icon-192.png","/assets/icon-512.png","/assets/sar-logo.svg"]).catch(() => {}))); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== TILE_CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  // Mapa OpenFreeMap: cache primeiro + revalida atrás (tiles imutáveis,
  // estilo/glyphs atualizam sem bloquear) = abertura instantânea.
  if (url.hostname === "tiles.openfreemap.org") {
    e.respondWith(caches.open(TILE_CACHE).then(async (cache) => {
      const hit = await cache.match(e.request);
      const net = fetch(e.request).then((r) => { if (r.ok) cache.put(e.request, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (e.request.mode === "navigate") {
    e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((cache) => { cache.put("/", c); cache.put(url.pathname, c.clone()); }); return r; }).catch(async () => (await caches.match(url.pathname)) || caches.match("/")));
    return;
  }
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then((cache) => cache.put(e.request, c)); } return r; }).catch(() => caches.match(e.request)));
});

// Push (FCM web / Web Push): acorda mesmo com a app fechada, ícone SVG
// personalizado por tipo, vibração tipo chamada nos urgentes.
const PUSH_ICONS = { water: "/assets/push/water.svg", call: "/assets/push/call.svg", scan: "/assets/push/scan.svg", flame: "/assets/push/flame.svg", bell: "/assets/push/bell.svg" };
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { notification: { title: "Sar Scan", body: e.data ? e.data.text() : "" } }; }
  const n = d.notification || d;
  const data = d.data || {};
  const type = data.type || n.type || "bell";
  const urgent = type === "call" || type === "water";
  // App aberta e visível + mensagem: só som soft no cliente, sem notificação.
  if (data.kind === "message") {
    e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      const visible = list.find((c) => c.visibilityState === "visible");
      if (visible) { visible.postMessage({ type: "sar:push-foreground", kind: "message" }); return; }
      return self.registration.showNotification(n.title || "Nova mensagem", {
        body: n.body || "Enviou-te uma mensagem na Comunidade.",
        icon: data.callerAvatar || n.icon || PUSH_ICONS.bell, badge: PUSH_ICONS.bell, tag: "message", renotify: true,
        vibrate: [160, 80, 160], data: { url: data.url || "/comunidade" },
      });
    }));
    return;
  }
  if (data.kind === "call" || data.kind === "call-ended") {
    e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      const visible = list.find((c) => c.visibilityState === "visible");
      if (visible) { visible.postMessage({ type: "sar:push-foreground", kind: data.kind }); return; }
      return self.registration.showNotification(n.title || "Sar Scan", {
        body: n.body || "", icon: data.callerAvatar || PUSH_ICONS.call, badge: PUSH_ICONS.call,
        tag: "call", renotify: true, requireInteraction: data.kind === "call",
        vibrate: [220, 100, 220, 100, 320], data: { url: data.url || "/comunidade" },
      });
    }));
    return;
  }
  e.waitUntil(self.registration.showNotification(n.title || "Sar Scan", {
    body: n.body || "",
    icon: PUSH_ICONS[type] || PUSH_ICONS.bell,
    badge: PUSH_ICONS[type] || PUSH_ICONS.bell,
    image: PUSH_ICONS[type] || PUSH_ICONS.bell,
    tag: data.tag || type,
    renotify: true,
    requireInteraction: urgent,
    vibrate: urgent ? [220, 100, 220, 100, 320] : [160, 80, 160],
    data: { url: data.url || n.click_action || "/" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/";
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ("focus" in c) { c.navigate(url).catch(() => {}); return c.focus(); } }
    return clients.openWindow(url);
  }));
});
