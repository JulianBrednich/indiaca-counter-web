// Führt das YOLO-Modell in einem eigenen Thread aus: auf der Grafikeinheit (WebGPU), sonst auf dem Prozessor.
// Bewusst nicht `ort.webgpu`: dessen Laufzeit braucht in Safari beim Laden über 1,5 GB, iPhones beenden die Seite dann.
let ort

const W = 640, H = 384, MIN_CONFIDENCE = 0.25, MAX_OVERLAP = 0.5
let session, name

async function open(file, provider) {
  ort = await import("../ort/" + file)
  ort = ort.default ?? ort
  ort.env.wasm.wasmPaths = new URL("../ort/", import.meta.url).href
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1
  ort.env.logLevel = "error"
  const model = await (await fetch(new URL("../modell/indiaca.onnx", import.meta.url))).arrayBuffer()
  session = await ort.InferenceSession.create(model, { executionProviders: [provider] })
  await infer(new Float32Array(3 * W * H))            // der erste Lauf dauert lange
}

/** Die zweite Laufzeit wird nur geladen, wenn die Grafikeinheit fehlt oder versagt. Das spart Speicher. */
async function load(forceCpu) {
  try {
    if (!forceCpu && await navigator.gpu?.requestAdapter()) { await open("ort.all.min.mjs", "webgpu"); name = "Grafikeinheit"; return }
  } catch (error) { console.warn(error); session = null }
  try { await open("ort.wasm.min.mjs", "wasm"); name = "Prozessor" } catch (error) {
    console.warn(error); throw new Error("Das Erkennungsmodell konnte nicht geladen werden.")
  }
}

async function infer(input) {
  const out = await session.run({ images: new ort.Tensor("float32", input, [1, 3, H, W]) })
  return out.output0.getData()
}

/** Behält von sich überlappenden Kästen nur den sichersten. */
function select(o) {
  const n = o.length / 5, found = []
  for (let i = 0; i < n; i++) if (o[4 * n + i] >= MIN_CONFIDENCE) found.push([o[i], o[n + i], o[2 * n + i], o[3 * n + i], o[4 * n + i]])
  found.sort((a, b) => b[4] - a[4])
  const kept = []
  for (const a of found) {
    const covered = kept.some((b) => {
      const w = Math.min(a[0] + a[2] / 2, b[0] + b[2] / 2) - Math.max(a[0] - a[2] / 2, b[0] - b[2] / 2)
      const h = Math.min(a[1] + a[3] / 2, b[1] + b[3] / 2) - Math.max(a[1] - a[3] / 2, b[1] - b[3] / 2)
      const both = Math.max(0, w) * Math.max(0, h)
      return both / (a[2] * a[3] + b[2] * b[3] - both) > MAX_OVERLAP
    })
    if (!covered) kept.push(a)
  }
  return kept
}

const input = new Float32Array(3 * W * H)
onmessage = async ({ data }) => {
  try {
    if (data.load) { await load(data.cpu); postMessage({ ready: name }); return }
    const begin = performance.now(), { pixels, area } = data, rgba = new Uint8ClampedArray(pixels), size = W * H
    for (let i = 0, j = 0; i < size; i++, j += 4) {
      input[i] = rgba[j] / 255; input[size + i] = rgba[j + 1] / 255; input[2 * size + i] = rgba[j + 2] / 255
    }
    const detections = select(await infer(input)).map(([x, y, w, h, c]) =>
      ({ x: (x - area.x) / area.w, y: (y - area.y) / area.h, w: w / area.w, h: h / area.h, c }))
    postMessage({ detections, ms: performance.now() - begin })
  } catch (error) { postMessage({ error: error.message }) }
}
