// Rechnet das YOLO-Modell direkt auf der Grafikeinheit (WebGPU). Ersetzt dort onnxruntime-web, das auf iPhones
// ein Mehrfaches an Zeit und Speicher braucht. Ablauf und Gewichte schreibt yolo/export_web.py.
//
// Ein Tensor ist [Puffer, erster Block, Blöcke, Höhe, Breite]. Ein Block sind vier Kanäle, gespeichert als vec4.

const W = 640, H = 384  // Eingang des Modells
const BINS = 16         // so viele Stufen hat jede der vier Kastenseiten

const place = (name, [, first, , h, w]) => `fn ${name}(b: u32, y: u32, x: u32) -> u32 { return ((${first}u + b) * ${h}u + y) * ${w}u + x; }\n`
const io = (x, y) => `@group(0) @binding(0) var<storage, read> X: array<V>;\n@group(0) @binding(1) var<storage, read_write> Y: array<V>;\n${place("ix", x)}${place("iy", y)}`
const main = (y, body, size = "8, 8, 1") => `@compute @workgroup_size(${size}) fn main(@builtin(global_invocation_id) g: vec3u) {\n  if (g.x >= ${y[4]}u || g.y >= ${y[3]}u) { return; }\n${body}}\n`

const SHADERS = {
  conv({ x, y, k, s, deep, silu }) {
    const n = k * k, p = k >> 1, taps = [...Array(n).keys()]
    // Rand: Punkte außerhalb zählen als 0
    const edge = k === 1 ? "" : [["x", x[4]], ["y", x[3]]].map(([a, size]) => [...Array(k).keys()].map((d) =>
      `  let ${a}${d} = i32(g.${a} * ${s}u) + ${d - p}; let m${a}${d} = F(${a}${d} >= 0 && ${a}${d} < ${size}); let c${a}${d} = u32(clamp(${a}${d}, 0, ${size - 1}));\n`).join("")).join("")
    const read = (b, t) => k === 1 ? `X[ix(${b}, g.y * ${s}u, g.x * ${s}u)]` : `X[ix(${b}, cy${t / k | 0}, cx${t % k})] * (my${t / k | 0} * mx${t % k})`
    const sum = deep
      ? taps.map((t) => `  a += K[g.z * ${n}u + ${t}u] * (${read("g.z", t)});\n`).join("")
      : `  let o = g.z * ${x[2] * n}u;\n  for (var b = 0u; b < ${x[2]}u; b++) {\n${taps.map((t) => `    a += K[o + b * ${n}u + ${t}u] * (${read("b", t)});\n`).join("")}  }\n`
    return io(x, y) + `@group(0) @binding(2) var<storage, read> K: array<${deep ? "V" : "M"}>;\n@group(0) @binding(3) var<storage, read> B: array<V>;\n` +
      main(y, `${edge}  var a = B[g.z];\n${sum}  Y[iy(g.z, g.y, g.x)] = ${silu ? "a / (V(1) + exp(min(-a, V(10))))" : "a"};\n`)
  },
  copy: ({ x, y, zoom }) => io(x, y) + main(y, `  Y[iy(g.z, g.y, g.x)] = X[ix(g.z, g.y / ${zoom}u, g.x / ${zoom}u)];\n`),
  add: ({ x, y, z }) => io(x, y) + `@group(0) @binding(2) var<storage, read> Z: array<V>;\n` + place("iz", z) + main(y, `  Y[iy(g.z, g.y, g.x)] = X[ix(g.z, g.y, g.x)] + Z[iz(g.z, g.y, g.x)];\n`),
  pool: ({ x, y }) => io(x, y) + main(y, `  var a = V(-60000);
  for (var v = max(g.y, 2u) - 2u; v <= min(g.y + 2u, ${x[3] - 1}u); v++) { for (var u = max(g.x, 2u) - 2u; u <= min(g.x + 2u, ${x[4] - 1}u); u++) { a = max(a, X[ix(g.z, v, u)]); } }
  Y[iy(g.z, g.y, g.x)] = a;\n`),
  attention({ x, y, key, value, scale }) {              // je Kopf liegen q, k, v hintereinander; g.z ist der Kopf
    const n = x[3] * x[4], all = 2 * key + value
    return io(x, y) + main(y, `  var weight: array<f32, ${n}>; var top = -1e9; let first = g.z * ${all}u;
  var q: array<vec4f, ${key}>; for (var b = 0u; b < ${key}u; b++) { q[b] = vec4f(X[ix(first + b, g.y, g.x)]); }
  for (var j = 0u; j < ${n}u; j++) { var a = 0.0; for (var b = 0u; b < ${key}u; b++) { a += dot(q[b], vec4f(X[ix(first + ${key}u + b, 0u, j)])); } weight[j] = a * ${scale}; top = max(top, weight[j]); }
  var total = 0.0; for (var j = 0u; j < ${n}u; j++) { weight[j] = exp(weight[j] - top); total += weight[j]; }
  for (var b = 0u; b < ${value}u; b++) { var a = vec4f(0); for (var j = 0u; j < ${n}u; j++) { a += weight[j] * vec4f(X[ix(first + ${2 * key}u + b, 0u, j)]); } Y[iy(g.z * ${value}u + b, g.y, g.x)] = V(a / total); }\n`, "4, 4, 1")
  },
}

/** Wandelt 16-Bit-Zahlen um; nicht jeder Browser kennt Float16Array. */
const HALF = new Float32Array(65536).map((_, i) => {
  const e = i >> 10 & 31, m = i & 1023, v = e === 0 ? m * 2 ** -24 : e === 31 ? (m ? NaN : Infinity) : (1 + m / 1024) * 2 ** (e - 15)
  return i & 32768 ? -v : v
})

export class Gpu {
  #device; #half; #picture; #area; #prepare; #image; #steps = []; #reads = []; #staging; #plan; #lost = null

  /** Liefert null, wenn es keine Grafikeinheit gibt. */
  static async create(folder) {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" })
    if (!adapter) return null
    const gpu = new Gpu()
    await gpu.#load(adapter, folder)
    return gpu
  }

  async #load(adapter, folder) {
    const half = this.#half = adapter.features.has("shader-f16"), unit = half ? 8 : 16      // Bytes je vec4
    const d = this.#device = await adapter.requestDevice({ requiredFeatures: half ? ["shader-f16"] : [] })
    d.lost.then((info) => { this.#lost = "Die Grafikeinheit wurde unterbrochen. Lade die Seite neu. " + info.message })
    d.pushErrorScope("validation"); d.pushErrorScope("out-of-memory")
    const [plan, bytes] = await Promise.all([fetch(new URL("indiaca.json", folder)).then((r) => r.json()), fetch(new URL("indiaca.bin", folder)).then((r) => r.arrayBuffer())])
    this.#plan = plan
    const head = `${half ? "enable f16;\nalias F = f16; alias V = vec4<f16>; alias M = mat4x4<f16>;" : "alias F = f32; alias V = vec4f; alias M = mat4x4f;"}\n`
    const STORAGE = GPUBufferUsage.STORAGE, buffers = plan.buffers.map((n) => d.createBuffer({ size: n * unit, usage: STORAGE | GPUBufferUsage.COPY_SRC }))
    const raw = new Uint16Array(bytes), weights = (from, n) => {
      const b = d.createBuffer({ size: n * unit / 4, usage: STORAGE, mappedAtCreation: true })
      if (half) new Uint16Array(b.getMappedRange()).set(raw.subarray(from, from + n)); else new Float32Array(b.getMappedRange()).set(Array.from(raw.subarray(from, from + n), (v) => HALF[v]))
      b.unmap(); return b
    }
    const pipelines = new Map(), pipeline = (code) => {
      if (!pipelines.has(code)) pipelines.set(code, d.createComputePipelineAsync({ layout: "auto", compute: { module: d.createShaderModule({ code: head + code }) } }))
      return pipelines.get(code)
    }
    const step = async (code, list, size) => {
      const p = await pipeline(code)
      return { p, size, group: d.createBindGroup({ layout: p.getBindGroupLayout(0), entries: list.map((buffer, binding) => ({ binding, resource: { buffer } })) }) }
    }
    // Bild einpassen wie beim Training: nichts verzerren, Rand grau. Vier Proben je Punkt glätten beim Verkleinern.
    this.#image = buffers[0]; this.#area = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
    this.#prepare = await pipeline(`@group(0) @binding(0) var T: texture_2d<f32>;\n@group(0) @binding(1) var S: sampler;\n@group(0) @binding(2) var<uniform> A: vec4f;\n@group(0) @binding(3) var<storage, read_write> Y: array<V>;
fn at(p: vec2f) -> vec3f { return textureSampleLevel(T, S, (p - A.xy) / A.zw, 0).rgb; }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let p = vec2f(g.xy) + 0.5; var c = vec3f(114.0 / 255.0);
  if (all(p > A.xy) && all(p < A.xy + A.zw)) { c = (at(p + vec2f(-0.25, -0.25)) + at(p + vec2f(0.25, -0.25)) + at(p + vec2f(-0.25, 0.25)) + at(p + vec2f(0.25, 0.25))) / 4; }
  Y[g.y * ${W}u + g.x] = V(vec4f(c, 0));
}\n`)
    this.#steps = await Promise.all([...plan.ops.map((o) => {
      const list = [buffers[o.x[0]], buffers[o.y[0]]], { x, y } = o
      if (o.op === "conv") list.push(weights(o.w, y[2] * 4 * (o.deep ? 1 : x[2] * 4) * o.k ** 2), weights(o.b, y[2] * 4))
      if (o.op === "add") list.push(buffers[o.z[0]])
      const attention = o.op === "attention", tile = attention ? 4 : 8
      return step(SHADERS[o.op](o), list, [Math.ceil(y[4] / tile), Math.ceil(y[3] / tile), attention ? o.heads : y[2]])
    })])
    let at = 0
    for (const t of [...plan.score, ...plan.box]) {
      const size = t[2] * t[3] * t[4] * unit
      this.#reads.push({ buffer: buffers[t[0]], from: t[1] * t[3] * t[4] * unit, at, size }); at += size
    }
    this.#staging = d.createBuffer({ size: at, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST })
    for (let i = 0; i < 2; i++) { const error = await d.popErrorScope(); if (error) throw new Error(error.message) }
  }

  /** Platz für das Kamerabild, solange die Größe gleich bleibt. */
  #place(width, height, area) {
    const d = this.#device
    this.#picture?.texture.destroy()
    const texture = d.createTexture({ size: [width, height], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT })
    d.queue.writeBuffer(this.#area, 0, new Float32Array([area.x, area.y, area.w, area.h]))
    const list = [texture.createView(), d.createSampler({ magFilter: "linear", minFilter: "linear" }), { buffer: this.#area }, { buffer: this.#image }]
    this.#picture = { texture, width, height, group: d.createBindGroup({ layout: this.#prepare.getBindGroupLayout(0), entries: list.map((resource, binding) => ({ binding, resource })) }) }
  }

  /** @param source Leinwand mit dem Bild. @param area wo es im Eingang des Modells liegt.
   *  Liefert [x, y, Breite, Höhe, Sicherheit] in Punkten des Eingangs für alle Treffer. */
  async run(source, width, height, area, minimum) {
    if (this.#lost) throw new Error(this.#lost)
    const d = this.#device, plan = this.#plan
    if (this.#picture?.width !== width || this.#picture.height !== height) this.#place(width, height, area)
    d.queue.copyExternalImageToTexture({ source }, { texture: this.#picture.texture }, [width, height])
    const encoder = d.createCommandEncoder(), pass = encoder.beginComputePass()
    pass.setPipeline(this.#prepare); pass.setBindGroup(0, this.#picture.group); pass.dispatchWorkgroups(W / 8, H / 8)
    for (const { p, group, size } of this.#steps) { pass.setPipeline(p); pass.setBindGroup(0, group); pass.dispatchWorkgroups(...size) }
    pass.end()
    for (const r of this.#reads) encoder.copyBufferToBuffer(r.buffer, r.from, this.#staging, r.at, r.size)
    d.queue.submit([encoder.finish()])
    await this.#staging.mapAsync(GPUMapMode.READ)
    const range = this.#staging.getMappedRange(), unit = this.#half ? 2 : 4, raw = this.#half ? new Uint16Array(range) : new Float32Array(range)
    const value = this.#half ? (i) => HALF[raw[i]] : (i) => raw[i]
    const found = [], limit = Math.log(minimum / (1 - minimum))
    plan.score.forEach(([, , , h, w], level) => {
      const score = this.#reads[level].at / unit, box = this.#reads[level + plan.score.length].at / unit, step = H / h
      for (let i = 0; i < w * h; i++) {
        const s = value(score + 4 * i)
        if (s < limit) continue
        const side = [0, 1, 2, 3].map((k) => {            // Abstand zur Kante: Mittelwert der Stufen, gewichtet mit Softmax
          let total = 0, sum = 0
          for (let b = 0; b < BINS; b++) { const c = k * BINS + b, e = Math.exp(value(box + ((c >> 2) * w * h + i) * 4 + (c & 3))); total += e; sum += e * b }
          return sum / total
        })
        const x = i % w + 0.5, y = (i / w | 0) + 0.5
        found.push([(x + (side[2] - side[0]) / 2) * step, (y + (side[3] - side[1]) / 2) * step, (side[0] + side[2]) * step, (side[1] + side[3]) * step, 1 / (1 + Math.exp(-s))])
      }
    })
    this.#staging.unmap()
    return found
  }
}
