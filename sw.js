/* AZARAKOR-LOTO5_90 — service worker.
   Mise à jour : changer VERSION à chaque publication. Le navigateur détecte le nouveau sw.js, installe un cache
   neuf (jeu de fichiers cohérent), supprime les anciens caches, puis l'application propose de recharger. */
const VERSION = "3.0.0";
const CACHE = "azarakor-" + VERSION;
const ASSETS = ["./", "./index.html", "./app-core.js", "./xlsx-lite.js", "./manifest.webmanifest",
  "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith(
    caches.open(CACHE).then((c) =>
      c.match(req, { ignoreSearch: true }).then((hit) => {
        if (hit) return hit;
        return fetch(req).then((res) => {
          if (res && res.ok && res.type === "basic") c.put(req, res.clone());
          return res;
        }).catch(() => (req.mode === "navigate" ? c.match("./index.html") : Response.error()));
      })
    )
  );
});
