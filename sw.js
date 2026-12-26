// Hält die ganze App offline bereit. Die Liste und die Version schreibt bauen.sh.
const VERSION = "indiaca-f77a929518", FILES = ["./", "README.md", "ansagen/100.m4a", "ansagen/1000.m4a", "ansagen/10000.m4a", "ansagen/200.m4a", "ansagen/2000.m4a", "ansagen/300.m4a", "ansagen/3000.m4a", "ansagen/400.m4a", "ansagen/4000.m4a", "ansagen/50.m4a", "ansagen/500.m4a", "ansagen/5000.m4a", "ansagen/600.m4a", "ansagen/6000.m4a", "ansagen/700.m4a", "ansagen/7000.m4a", "ansagen/800.m4a", "ansagen/8000.m4a", "ansagen/900.m4a", "ansagen/9000.m4a", "ansagen/liste.json", "ansagen/platzhalter.wav", "icons/180.png", "icons/192.png", "icons/512.png", "index.html", "js/app.js", "js/erkennung.js", "js/film.js", "js/kamera.js", "js/modell.js", "js/speicher.js", "js/spiel.js", "js/ton.js", "js/worker.js", "js/zaehler.js", "manifest.webmanifest", "modell/indiaca.onnx", "ort/ort-wasm-simd-threaded.jsep.mjs", "ort/ort-wasm-simd-threaded.jsep.wasm", "ort/ort-wasm-simd-threaded.mjs", "ort/ort-wasm-simd-threaded.wasm", "ort/ort.all.min.mjs", "ort/ort.wasm.min.mjs", "stil.css"]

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
