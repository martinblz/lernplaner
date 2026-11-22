// Offline-Speicher: Dateien beim ersten Öffnen merken, danach auch ohne Netz starten.
const CACHE = "lernplaner";
const CORE = ["./", "index.html", "app.js", "style.css", "data/lernstoff.json", "manifest.json", "icon-180.png", "icon-192.png", "icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

// Erst Netz (damit Updates ankommen), ohne Netz aus dem Speicher.
// shortcut: bei sehr langsamem Netz wartet die App aufs Netz, bei Bedarf auf "Speicher zuerst" umstellen.
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
