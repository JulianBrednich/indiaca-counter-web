// Nimmt einen Videostrom auf, führt pro Ballwechsel ein eigenes Video und zeichnet Kasten, Flugbahn und Zahl.
import { SHORTEST } from "./spiel.js"
import { putPart, loadVideo, deleteVideo, clearFilms } from "./speicher.js"

const TYPES = ["video/mp4;codecs=avc1.640028", "video/mp4;codecs=avc1.42E01F", "video/mp4", "video/webm;codecs=vp9", "video/webm"]

export class Tape {
  #recorder; #parts = []; #writes = []; #startedAt = null; #marks = []; #failure = null; #stopped = null

  constructor(id, stream, bitsPerSecond) {
    this.id = id
    const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t))
    this.#recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: bitsPerSecond })
    this.#recorder.onstart = () => { this.#startedAt = performance.now() }
    this.#recorder.onerror = (e) => { this.#failure = e.error ?? new Error("Die Aufnahme ist abgebrochen.") }
    this.#recorder.ondataavailable = ({ data }) => {
      if (!data.size) return
      const i = this.#parts.push(null) - 1
      this.#writes.push(putPart(id, i, data).catch(() => { this.#parts[i] = data }))      // privater Modus: im Speicher behalten
    }
  }

  start() { this.#recorder.start(2000) }
  get isRunning() { return this.#startedAt !== null }
  get type() { return this.#recorder.mimeType.split(";")[0] }

  /** Merkt sich, wo im Video das Bild mit der Spielzeit t liegt. */
  mark(t) { if (this.isRunning) this.#marks.push([t, (performance.now() - this.#startedAt) / 1000]) }
  position(t) {
    const m = this.#marks
    if (!m.length) return 0
    const i = m.findIndex((p) => p[0] >= t)
    const [a, b] = m[i < 0 ? m.length - 1 : i]
    return Math.max(0, b + (t - a))
  }

  /** Beendet die Aufnahme, auch mehrfach aufrufbar. */
  end() {
    return this.#stopped ??= new Promise((done) => {
      if (this.#recorder.state === "inactive") return done()
      this.#recorder.onstop = done; this.#recorder.stop()
    }).then(() => Promise.all(this.#writes))
  }

  async discard() { await this.end(); await deleteVideo(this.id).catch(() => {}) }

  async finish() {
    await this.end()
    if (this.#failure) throw this.#failure
    const inMemory = this.#parts.some(Boolean)
    const video = inMemory && this.#parts.every(Boolean) ? new Blob(this.#parts, { type: this.type }) : await loadVideo(this.id, this.type)
    if (!video.size) throw new Error("Das Video ist leer.")
    if (inMemory && !this.#parts.every(Boolean)) throw new Error("Der Speicher ist voll.")
    return video
  }
}

/** Ein eigenes Video pro Ballwechsel. Behalten wird immer nur das letzte: Das alte wird gelöscht, sobald der nächste Ballwechsel läuft.
 *  Zwischen zwei Ballwechseln wird schon weitergefilmt und alle paar Sekunden neu begonnen, damit der Aufschlag mit im Bild ist. */
export class FilmRoll {
  static #number = 0
  #stream; #tape; #since = null; #wasOpen = false; #last = null

  constructor(stream) { this.#stream = stream; this.#next() }

  static clear() { return clearFilms().catch(() => {}) }

  mark(t) { this.#tape.mark(t) }

  /** Nach jedem Bild aufrufen. */
  update(t, d, log) {
    this.#since ??= t
    if (log.isOpen) {
      if (log.rally === SHORTEST) { this.#last?.tape.discard(); this.#last = null }
    } else if (this.#wasOpen && log.rally >= SHORTEST) {
      this.#last = { tape: this.#tape, highlights: log.highlights() }
      this.#tape.end(); this.#next()
    } else if (this.#wasOpen || t - this.#since > (d ? 12 : 5)) {      // nicht, während jemand zum Aufschlag ansetzt
      this.#tape.discard(); this.#next()
    }
    this.#wasOpen = log.isOpen
  }

  #next() { this.#tape = new Tape("film-" + ++FilmRoll.#number, this.#stream, 8e6); this.#tape.start(); this.#since = null }

  /** Der laufende oder zuletzt beendete Ballwechsel als {tape, highlights}, sonst null. */
  finish(log) {
    if (this.#wasOpen && log.rally >= SHORTEST) return { tape: this.#tape, highlights: log.highlights() }
    this.#tape.discard()
    return this.#last
  }
}

/** Schreibt die Ausschnitte [von, bis] eines Films als neues Video. Der Browser kann nur in Echtzeit aufnehmen. */
export async function makeReel(file, ranges, progress) {
  const url = URL.createObjectURL(file), v = document.createElement("video"), canvas = document.createElement("canvas")
  Object.assign(v, { muted: true, playsInline: true, preload: "auto", className: "verborgen" }); document.body.append(v)
  const event = (name) => new Promise((ok, no) => { v.addEventListener(name, ok, { once: true }); v.addEventListener("error", () => no(new Error("Das Video ist nicht lesbar.")), { once: true }) })
  let running = true, recorder
  try {
    const ready = event("loadedmetadata"); v.src = url; await ready
    canvas.width = v.videoWidth; canvas.height = v.videoHeight
    const c = canvas.getContext("2d", { alpha: false }), total = ranges.reduce((a, [from, to]) => a + to - from, 0), parts = []
    const draw = () => { if (!running) return; c.drawImage(v, 0, 0); v.requestVideoFrameCallback(draw) }
    v.requestVideoFrameCallback(draw)
    recorder = new MediaRecorder(canvas.captureStream(60), { mimeType: TYPES.find((t) => MediaRecorder.isTypeSupported(t)), videoBitsPerSecond: 14e6 })
    recorder.ondataavailable = ({ data }) => { if (data.size) parts.push(data) }
    let before = 0
    for (const [from, to] of ranges) {
      const there = event("seeked"); v.currentTime = from; await there
      c.drawImage(v, 0, 0)
      await v.play()
      if (recorder.state === "inactive") recorder.start(1000); else recorder.resume()
      while (v.currentTime < to && !v.ended) {
        if (document.hidden) throw new Error("Bitte die Seite dabei offen lassen.")
        progress(Math.min(1, (before + Math.max(0, v.currentTime - from)) / total)); await new Promise((r) => setTimeout(r, 40))
      }
      recorder.pause(); v.pause(); before += to - from       // Springen nicht mitfilmen
    }
    await new Promise((ok) => { recorder.onstop = ok; recorder.stop() })
    return new Blob(parts, { type: recorder.mimeType.split(";")[0] })
  } finally {
    running = false
    if (recorder && recorder.state !== "inactive") recorder.stop()
    v.pause(); v.removeAttribute("src"); v.load(); v.remove(); URL.revokeObjectURL(url)
  }
}

/** Kasten um das Indiaca und seine letzte Flugbahn. */
export function drawOverlay(c, width, height, d, trail) {
  const u = height / 1080
  c.save()
  c.lineCap = "round"; c.lineWidth = 10 * u
  for (let i = 1; i < trail.length; i++) {
    c.strokeStyle = `rgba(255, 214, 10, ${i / trail.length})`
    c.beginPath(); c.moveTo(trail[i - 1].x * width, trail[i - 1].y * height); c.lineTo(trail[i].x * width, trail[i].y * height); c.stroke()
  }
  if (d) {
    const m = 12 * u, w = d.w * width + 2 * m, h = d.h * height + 2 * m
    c.strokeStyle = "rgb(48, 209, 88)"; c.lineWidth = 6 * u
    c.beginPath(); c.roundRect(d.x * width - w / 2, d.y * height - h / 2, w, h, Math.min(16 * u, w / 2, h / 2)); c.stroke()
  }
  c.restore()
}

/** Die Zahl oben links, wie sie im gesicherten Video steht. */
export function drawCount(c, height, count) {
  const u = height / 1080
  c.save()
  c.font = `700 ${170 * u}px ui-rounded, "SF Pro Rounded", system-ui, sans-serif`
  const w = Math.max(c.measureText(count).width, 162 * u) + 70 * u, h = 203 * u
  c.fillStyle = "rgba(0, 0, 0, 0.45)"; c.beginPath(); c.roundRect(50 * u, 50 * u, w, h, 50 * u); c.fill()
  c.fillStyle = "white"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(count, 50 * u + w / 2, 50 * u + h * 0.54)
  c.restore()
}
