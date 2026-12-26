// Hält die ganze App offline bereit. Die Liste und die Version schreibt bauen.sh.
const VERSION = "indiaca-bce6fb518c", FILES = ["./", "README.md", "ansagen/liste.json", "ansagen/platzhalter.wav", "icons/180.png", "icons/192.png", "icons/512.png", "index.html", "js/app.js", "js/erkennung.js", "js/film.js", "js/kamera.js", "js/modell.js", "js/speicher.js", "js/spiel.js", "js/ton.js", "js/worker.js", "js/zaehler.js", "manifest.webmanifest", "modell/indiaca.onnx", "ort/ort-wasm-simd-threaded.asyncify.mjs", "ort/ort-wasm-simd-threaded.asyncify.wasm", "ort/ort.webgpu.min.mjs", "stil.css"]

self.addEventListener("install", (e) => e.waitUntil((async () => {
  const cache = await caches.open(VERSION)
  await cache.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))
  await self.skipWaiting()
})()))
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith("indiaca-") && name !== VERSION) await caches.delete(name)
  await self.clients.claim()
})()))
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || !e.request.url.startsWith(self.registration.scope)) return
  e.respondWith((async () => (await (await caches.open(VERSION)).match(e.request, { ignoreSearch: true })) ?? fetch(e.request))())
})
