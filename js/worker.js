// Rechnet das YOLO-Modell in einem eigenen Thread auf dem Prozessor, wenn der Browser keine Grafikeinheit anbietet (sonst gpu.js).
const W = 640, H = 384
let ort, session, input

async function load() {
  ort = await import("../ort/ort.wasm.min.mjs")
  ort.env.wasm.wasmPaths = new URL("../ort/", import.meta.url).href
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1
  ort.env.logLevel = "error"
  const model = await (await fetch(new URL("../modell/indiaca.onnx", import.meta.url))).arrayBuffer()
  session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"] })
}

/** Liefert [x, y, Breite, Höhe, Sicherheit] in Bildpunkten für alle Treffer. */
async function run(rgba, minimum) {
  const size = W * H
  input ??= new Float32Array(3 * size)
  for (let i = 0, j = 0; i < size; i++, j += 4) {
    input[i] = rgba[j] / 255; input[size + i] = rgba[j + 1] / 255; input[2 * size + i] = rgba[j + 2] / 255
  }
  const o = (await session.run({ images: new ort.Tensor("float32", input, [1, 3, H, W]) })).output0.data
  const n = o.length / 5, found = []
  for (let i = 0; i < n; i++) if (o[4 * n + i] >= minimum) found.push([o[i], o[n + i], o[2 * n + i], o[3 * n + i], o[4 * n + i]])
  return found
}

onmessage = async ({ data }) => {
  try {
    if (data.load) { await load(); postMessage({}) } else postMessage({ found: await run(new Uint8ClampedArray(data.pixels), data.minimum) })
  } catch (error) { console.warn(error); postMessage({ error: error.message }) }
}
