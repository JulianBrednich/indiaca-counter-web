// Findet das Indiaca im Bild. Es ist immer höchstens ein Bild unterwegs.
import { Gpu } from "./gpu.js"

const W = 640, H = 384, MIN_CONFIDENCE = 0.25, MAX_OVERLAP = 0.5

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

/** Prozessor: Bild hier verkleinern, im Worker rechnen. */
class Cpu {
  #worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" })
  #context = Object.assign(document.createElement("canvas"), { width: W, height: H }).getContext("2d", { willReadFrequently: true, alpha: false })

  static async create() {
    const cpu = new Cpu()
    try { await cpu.#ask({ load: true }) } catch { throw new Error("Das Erkennungsmodell konnte nicht geladen werden.") }
    return cpu
  }

  async run(image, width, height, area, minimum) {
    const c = this.#context
    c.fillStyle = "rgb(114,114,114)"; c.fillRect(0, 0, W, H)
    c.imageSmoothingQuality = "medium"
    c.drawImage(image, area.x, area.y, area.w, area.h)
    const pixels = c.getImageData(0, 0, W, H).data.buffer
    return (await this.#ask({ pixels, minimum }, [pixels])).found
  }

  #ask(message, transfer = []) {
    return new Promise((resolve, reject) => {
      this.#worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data)
      this.#worker.onerror = (e) => reject(new Error(e.message || "Die Erkennung ist abgestürzt."))
      this.#worker.postMessage(message, transfer)
    })
  }
}

export class Detector {
  #engine

  /** Liefert, worauf gerechnet wird und wie lange ein Bild etwa dauert. */
  async load() {
    const blank = Object.assign(document.createElement("canvas"), { width: 1280, height: 720 })
    blank.getContext("2d", { alpha: false }).fillRect(0, 0, 1280, 720)
    const measure = async () => {
      await this.detect(blank, 1280, 720)               // der erste Lauf dauert länger
      const begin = performance.now()
      for (let i = 0; i < 3; i++) await this.detect(blank, 1280, 720)
      return (performance.now() - begin) / 3
    }
    if (!new URLSearchParams(location.search).has("prozessor")) {
      try {
        this.#engine = await Gpu.create(new URL("../modell/", import.meta.url))
        if (this.#engine) return { ready: "Grafikeinheit", ms: await measure() }
      } catch (error) { console.warn(error) }
    }
    this.#engine = await Cpu.create()
    return { ready: "Prozessor", ms: await measure() }
  }

  async detect(image, width, height) {
    const s = Math.min(W / width, H / height), w = width * s, h = height * s, area = { x: (W - w) / 2, y: (H - h) / 2, w, h }
    const begin = performance.now(), found = select(await this.#engine.run(image, width, height, area, MIN_CONFIDENCE))
    return {
      detections: found.map(([x, y, bw, bh, c]) => ({ x: (x - area.x) / w, y: (y - area.y) / h, w: bw / w, h: bh / h, c })),
      ms: performance.now() - begin,
    }
  }
}
