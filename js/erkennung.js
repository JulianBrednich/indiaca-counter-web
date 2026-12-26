// Schickt Bilder an das Modell. Es ist immer höchstens ein Bild unterwegs.

const W = 640, H = 384

export class Detector {
  #worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" })
  #canvas = Object.assign(document.createElement("canvas"), { width: W, height: H })
  #context = this.#canvas.getContext("2d", { willReadFrequently: true, alpha: false })

  /** Liefert, worauf gerechnet wird und wie lange ein Bild etwa dauert. */
  load() { return this.#ask({ load: true, cpu: new URLSearchParams(location.search).has("prozessor") }) }

  /** Wie beim Training: ganzes Bild einpassen, nichts verzerren, Rand grau. */
  async detect(image, width, height) {
    const s = Math.min(W / width, H / height), w = width * s, h = height * s, area = { x: (W - w) / 2, y: (H - h) / 2, w, h }
    const c = this.#context, begin = performance.now()
    c.fillStyle = "rgb(114,114,114)"; c.fillRect(0, 0, W, H)
    c.imageSmoothingQuality = "medium"
    c.drawImage(image, area.x, area.y, w, h)
    const pixels = c.getImageData(0, 0, W, H).data.buffer, prepare = performance.now() - begin
    const result = await this.#ask({ pixels, area }, [pixels])
    return { detections: result.detections, ms: result.ms + prepare }
  }

  #ask(message, transfer = []) {
    return new Promise((resolve, reject) => {
      this.#worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data)
      this.#worker.onerror = (e) => reject(new Error(e.message || "Die Erkennung ist abgestürzt."))
      this.#worker.postMessage(message, transfer)
    })
  }
}
