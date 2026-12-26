// Führt das YOLO-Modell in einem eigenen Thread aus: auf der Grafikeinheit (gpu.js), sonst auf dem Prozessor (onnxruntime-web).
import { Gpu } from "./gpu.js"

const W = 640, H = 384, MIN_CONFIDENCE = 0.25, MAX_OVERLAP = 0.5
const MODEL = new URL("../modell/", import.meta.url)
let gpu, ort, session

async function load(forceCpu) {
  try { gpu = forceCpu ? null : await Gpu.create(MODEL) } catch (error) { console.warn(error); gpu = null }
  if (gpu) { await gpu.run(new Uint8ClampedArray(4 * W * H), MIN_CONFIDENCE); return "Grafikeinheit" }
  try {
    ort = await import("../ort/ort.wasm.min.mjs")
    ort.env.wasm.wasmPaths = new URL("../ort/", import.meta.url).href
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1
    ort.env.logLevel = "error"
    session = await ort.InferenceSession.create(await (await fetch(new URL("indiaca.onnx", MODEL))).arrayBuffer(), { executionProviders: ["wasm"] })
    await compute(new Uint8ClampedArray(4 * W * H))       // der erste Lauf dauert lange
    return "Prozessor"
  } catch (error) { console.warn(error); throw new Error("Das Erkennungsmodell konnte nicht geladen werden.") }
}

/** Rechnet auf dem Prozessor. */
let input
async function compute(rgba) {
  const size = W * H
  input ??= new Float32Array(3 * size)
  for (let i = 0, j = 0; i < size; i++, j += 4) {
    input[i] = rgba[j] / 255; input[size + i] = rgba[j + 1] / 255; input[2 * size + i] = rgba[j + 2] / 255
  }
  const o = (await session.run({ images: new ort.Tensor("float32", input, [1, 3, H, W]) })).output0.data
  const n = o.length / 5, found = []
  for (let i = 0; i < n; i++) if (o[4 * n + i] >= MIN_CONFIDENCE) found.push([o[i], o[n + i], o[2 * n + i], o[3 * n + i], o[4 * n + i]])
  return found
}

/** Behält von sich überlappenden Kästen nur den sichersten. */
function select(found) {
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

onmessage = async ({ data }) => {
  try {
    if (data.load) {
      const ready = await load(data.cpu), begin = performance.now(), blank = new Uint8ClampedArray(4 * W * H)
      for (let i = 0; i < 3; i++) await (gpu ? gpu.run(blank, MIN_CONFIDENCE) : compute(blank))
      postMessage({ ready, ms: (performance.now() - begin) / 3 }); return
    }
    const begin = performance.now(), { area } = data, rgba = new Uint8ClampedArray(data.pixels)
    const detections = select(gpu ? await gpu.run(rgba, MIN_CONFIDENCE) : await compute(rgba)).map(([x, y, w, h, c]) =>
      ({ x: (x - area.x) / area.w, y: (y - area.y) / area.h, w: w / area.w, h: h / area.h, c }))
    postMessage({ detections, ms: performance.now() - begin })
  } catch (error) { postMessage({ error: error.message }) }
}
