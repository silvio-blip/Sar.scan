// Sar scan PWA: rede primeiro (nunca servir app velha), cache só de apoio.
// v8: apaga caches antigos (podiam ter HTML guardado como JS/CSS pelo rewrite
// SPA, o que derrubava o arranque com erro de chunk + reload).
const CACHE = "sar-scan-v10-lima";
const TILE_CACHE = "sar-map-tiles-v1";
// SEM skipWaiting/clients.claim: o SW novo espera a app fechar e só
// assume na abertura seguinte. Tomar controlo a meio do arranque era
// o que fazia o código antigo recarregar a página do login ("crash").
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["/manifest.webmanifest?v=lima-v3","/assets/icon-192-lima-v3.png","/assets/icon-512-lima-v3.png","/assets/icon-maskable-512-lima-v3.png","/assets/apple-touch-icon-lima-v3.png"]).catch(() => {}))); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== TILE_CACHE).map((k) => caches.delete(k))))); });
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
  // Manifest/ícones versionados: rede sem cache HTTP antigo (era o
  // ícone azul guardado no Android no mesmo URL), guarda cópia nova.
  if (url.pathname === "/manifest.webmanifest" || /icon.*lima-v3|apple-touch-icon-lima-v3|favicon-lima-v3/.test(url.pathname)) {
    e.respondWith(fetch(e.request, { cache: "no-store" }).then((r) => {
      if (r.ok) { const c = r.clone(); caches.open(CACHE).then((cache) => cache.put(e.request, c)).catch(() => {}); }
      return r;
    }).catch(() => caches.match(e.request)));
    return;
  }
  if (e.request.mode === "navigate") {
    // Clones ANTES de qualquer cache.put: clonar depois de entregar o
    // corpo ao cache lançava "Response body is already used" a cada
    // arranque com SW novo (erro provado em headless).
    e.respondWith(fetch(e.request, { cache: "no-store" }).then((r) => {
      if (r.ok) {
        const c1 = r.clone(); const c2 = r.clone();
        caches.open(CACHE).then((cache) => { cache.put("/", c1); cache.put(url.pathname, c2); }).catch(() => {});
      }
      return r;
    }).catch(async () => (await caches.match(url.pathname)) || caches.match("/")));
    return;
  }
  e.respondWith(fetch(e.request).then(async (r) => {
    // Chunk stale: HTML/JSON do rewrite em vez de JS/CSS = tentar
    // outra vez sem cache; se continuar errado, erro limpo p/ o
    // ErrorBoundary recuperar 1x, nunca servir o veneno.
    const ct0 = r.headers.get("content-type") || "";
    if (/\.(js|css)$/.test(url.pathname) && (ct0.includes("text/html") || ct0.includes("application/json"))) {
      const retry = await fetch(e.request, { cache: "no-store" }).catch(() => null);
      const ct1 = retry?.headers.get("content-type") || "";
      if (!retry || ct1.includes("text/html") || ct1.includes("application/json")) return Response.error();
      return retry;
    }
    // Nunca guardar HTML do rewrite SPA como se fosse JS/CSS: era o
    // veneno que fazia o chunk falhar no arranque seguinte.
    const type = r.headers.get("content-type") || "";
    const isCode = /\.(js|css)$/.test(url.pathname);
    if (r.ok && !(isCode && type.includes("text/html"))) {
      const c = r.clone();
      caches.open(CACHE).then((cache) => cache.put(e.request, c)).catch(() => {});
    }
    return r;
  }).catch(async () => {
    const hit = await caches.match(e.request);
    if (hit && /\.(js|css)$/.test(url.pathname) && (hit.headers.get("content-type") || "").includes("text/html")) return Response.error();
    return hit;
  }));
});

// Push (FCM web / Web Push): acorda mesmo com a app fechada, ícone SVG
// personalizado por tipo, vibração tipo chamada nos urgentes.
const PUSH_ICONS = {
  water: "/assets/push/water.svg",
  call: "/assets/push/call.svg",
  scan: "/assets/push/scan.svg",
  flame: "/assets/push/flame.svg",
  bell: "/assets/push/bell.svg",
  message: "/assets/push/message.svg",
  photo: "/assets/push/photo.svg",
  sticker: "/assets/push/sticker.svg",
  location: "/assets/push/location.svg",
  friend: "/assets/push/friend.svg",
  group: "/assets/push/group.svg",
};
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { notification: { title: "Sar Scan", body: e.data ? e.data.text() : "" } }; }
  const n = d.notification || d;
  const data = d.data || {};
  const type = data.type || n.type || (data.kind === "message" ? "message" : "bell");
  const specificIcon = PUSH_ICONS[type] || PUSH_ICONS.bell;
  const urgent = type === "call" || type === "water";
  // App aberta e visível + mensagem: só som soft no cliente, sem notificação.
  if (data.kind === "message") {
    e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      const visible = list.find((c) => c.visibilityState === "visible");
      if (visible) { visible.postMessage({ type: "sar:push-foreground", kind: "message" }); return; }
      const msgTag = data.conversationId ? `msg-${data.conversationId}` : "message";
      return self.registration.showNotification(n.title || "Nova mensagem", {
        body: n.body || "Enviou-te uma mensagem na Comunidade.",
        icon: data.callerAvatar || n.icon || specificIcon,
        badge: specificIcon,
        tag: msgTag,
        renotify: true,
        vibrate: [160, 80, 160],
        data: { url: data.url || "/comunidade" },
      });
    }));
    return;
  }
  if (data.kind === "call" || data.kind === "call-ended") {
    e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      const visible = list.find((c) => c.visibilityState === "visible");
      if (visible) { visible.postMessage({ type: "sar:push-foreground", kind: data.kind }); return; }
      return self.registration.showNotification(n.title || "Sar Scan", {
        body: n.body || "",
        icon: data.callerAvatar || PUSH_ICONS.call,
        badge: PUSH_ICONS.call,
        tag: "call",
        renotify: true,
        requireInteraction: data.kind === "call",
        vibrate: [220, 100, 220, 100, 320],
        data: { url: data.url || "/comunidade" },
      });
    }));
    return;
  }
  e.waitUntil(self.registration.showNotification(n.title || "Sar Scan", {
    body: n.body || "",
    icon: data.callerAvatar || specificIcon,
    badge: specificIcon,
    image: specificIcon,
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
