// Hält die ganze App offline bereit. Die Liste und die Version schreibt bauen.sh.
const VERSION = "indiaca-ace83cca25", FILES = ["./", "README.md", "ansagen/1.m4a", "ansagen/10.m4a", "ansagen/100.m4a", "ansagen/1000.m4a", "ansagen/10000.m4a", "ansagen/11.m4a", "ansagen/12.m4a", "ansagen/13.m4a", "ansagen/14.m4a", "ansagen/15.m4a", "ansagen/16.m4a", "ansagen/17.m4a", "ansagen/18.m4a", "ansagen/19.m4a", "ansagen/1und.m4a", "ansagen/2.m4a", "ansagen/20.m4a", "ansagen/200.m4a", "ansagen/2000.m4a", "ansagen/2und.m4a", "ansagen/3.m4a", "ansagen/30.m4a", "ansagen/300.m4a", "ansagen/3000.m4a", "ansagen/3und.m4a", "ansagen/4.m4a", "ansagen/40.m4a", "ansagen/400.m4a", "ansagen/4000.m4a", "ansagen/4und.m4a", "ansagen/5.m4a", "ansagen/50.m4a", "ansagen/500.m4a", "ansagen/5000.m4a", "ansagen/5und.m4a", "ansagen/6.m4a", "ansagen/60.m4a", "ansagen/600.m4a", "ansagen/6000.m4a", "ansagen/6und.m4a", "ansagen/7.m4a", "ansagen/70.m4a", "ansagen/700.m4a", "ansagen/7000.m4a", "ansagen/7und.m4a", "ansagen/8.m4a", "ansagen/80.m4a", "ansagen/800.m4a", "ansagen/8000.m4a", "ansagen/8und.m4a", "ansagen/9.m4a", "ansagen/90.m4a", "ansagen/900.m4a", "ansagen/9000.m4a", "ansagen/9und.m4a", "ansagen/liste.json", "ansagen/platzhalter.wav", "ansagen/rekord.m4a", "ansagen/tick.wav", "icons/180.png", "icons/192.png", "icons/512.png", "index.html", "js/app.js", "js/erkennung.js", "js/film.js", "js/flug.js", "js/gpu.js", "js/kamera.js", "js/modell.js", "js/online.js", "js/rekorde.js", "js/speicher.js", "js/spiel.js", "js/teilen.js", "js/ton.js", "js/worker.js", "js/zaehler.js", "manifest.webmanifest", "modell/indiaca.bin", "modell/indiaca.json", "stil.css"]

self.addEventListener("install", (e) => e.waitUntil((async () => {
  const cache = await caches.open(VERSION)
  await cache.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))
  await self.skipWaiting()
})()))
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  let broken = false
  for (const name of await caches.keys()) if (name.startsWith("indiaca-") && name !== VERSION) {
    // Fassungen mit dieser Datei stürzen auf iPhones ab. Offene Seiten sofort durch die neue ersetzen.
    broken ||= !!(await (await caches.open(name)).match("ort/ort-wasm-simd-threaded.jsep.wasm") ?? await (await caches.open(name)).match("ort/ort.webgpu.min.mjs"))
    await caches.delete(name)
  }
  await self.clients.claim()
  if (broken) for (const page of await self.clients.matchAll({ type: "window" })) page.navigate(page.url).catch(() => {})
})()))
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || !e.request.url.startsWith(self.registration.scope)) return
  e.respondWith((async () => {
    const cache = await caches.open(VERSION), known = await cache.match(e.request, { ignoreSearch: true })
    if (known) return known
    const answer = await fetch(e.request)
    if (answer.status === 200 && /\/ort\/|\.onnx$/.test(e.request.url)) e.waitUntil(cache.put(e.request, answer.clone()))
    return answer
  })())
})
