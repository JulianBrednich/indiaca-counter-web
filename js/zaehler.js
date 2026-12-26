// Zählt Flüge zwischen zwei Spielern. Entspricht ios/IndiacaCounter/RallyCounter.swift und yolo/counter.py.
// Änderungen bitte in allen dreien machen und yolo/parity.sh laufen lassen. Die Werte sind dort erklärt.
//
// Eine Erkennung ist {x, y, w, h, c}: Mittelpunkt, Größe (0…1, Ursprung oben links) und Sicherheit.

const PARAMS = {
  confStart: 0.5, confKeep: 0.25, near: 0.10, maxSpeed: 2.5, gate: 0.05, lostAfter: 0.7,
  swing: 0.10, minSpeed: 0.20, window: 0.35, minInterval: 0.15,
  staticRadius: 0.02, staticAfter: 1.0, staticGap: 0.2, staticForget: 4.0,
  carryAfter: 2.0, freeWindow: 0.2, freeSpeed: 5.0, freeGravity: 8.0, maxGravity: 70.0, freeError: 0.08, freeTime: 0.06,
  steepSpeed: 1.5, steepGravity: 20.0, steepTime: 0.2, confFlight: 0.6,
}
const WIDE = { ...PARAMS, swing: 0.07 }          // Weitwinkel 0,5×: alles ist kleiner im Bild

const sum = (list, f) => list.reduce((a, v, i) => a + f(v, i), 0)

/** Zieht die Ausgleichsgerade ab. */
function withoutLine(v, t) {
  const mt = sum(t, (a) => a) / t.length, mv = sum(v, (a) => a) / t.length
  const slope = sum(t, (a, i) => (a - mt) * (v[i] - mv)) / sum(t, (a) => (a - mt) ** 2)
  return { rest: v.map((a, i) => a - mv - slope * (t[i] - mt)), slope }
}

export class RallyCounter {
  #p
  count = 0
  events = []
  #pos = null; #time = 0; #vel = { x: 0, y: 0 }; #direction = 0; #lo = 0; #hi = 0
  #history = []; #lastEvent = -9; #spots = []
  #carried = true           // in der Hand, bis ein freier Flug zu sehen ist
  #freeSince = null

  constructor(wide = false) { this.#p = wide ? WIDE : PARAMS }

  /** Verarbeitet ein Bild und liefert die als Indiaca gewählte Erkennung. */
  update(t, detections, aspect) {
    detections = this.#moving(t, detections, aspect)
    if (this.#pos && t - this.#time > this.#p.lostAfter) this.#newTrack()
    let best = null, top = -Infinity
    if (this.#pos) {
      const pos = this.#pos, vel = this.#vel, dt = Math.max(t - this.#time, 1e-3)
      const px = pos.x + vel.x * dt, py = pos.y + vel.y * dt
      for (const d of detections) {
        const far = Math.hypot(d.x - pos.x, d.y * aspect - pos.y)
        if (far >= this.#p.gate + this.#p.maxSpeed * dt || d.c < (far < this.#p.near ? this.#p.confKeep : this.#p.confStart)) continue
        const score = d.c - 2 * Math.hypot(d.x - px, d.y * aspect - py)
        if (score > top) { top = score; best = d }
      }
      if (!best) return null
      this.#vel = { x: 0.5 * (vel.x + (best.x - pos.x) / dt), y: 0.5 * (vel.y + (best.y * aspect - pos.y) / dt) }
    } else {
      for (const d of detections) if (d.c > top) { top = d.c; best = d }
      if (!best || best.c < this.#p.confStart) return null
      this.#lo = this.#hi = best.x
    }
    this.#pos = { x: best.x, y: best.y * aspect }
    this.#time = t
    this.#checkSwing(t, best.x, best.y * aspect, best.c, Math.hypot(best.w, best.h * aspect))
    return best
  }

  /** Entfernt Treffer an Stellen, an denen dauerhaft etwas erkannt wird. */
  #moving(t, detections, aspect) {
    const isStatic = (s) => s.last - s.first >= this.#p.staticAfter
    this.#spots = this.#spots.filter((s) => t - s.last < (isStatic(s) ? this.#p.staticForget : this.#p.staticGap))
    return detections.filter((d) => {
      const near = this.#spots.filter((s) => Math.hypot(d.x - s.x, d.y * aspect - s.y) < this.#p.staticRadius)
      if (!near.length) { this.#spots.push({ x: d.x, y: d.y * aspect, first: t, last: t, hits: 1 }); return true }
      for (const s of near) { s.last = t; s.hits++ }
      return !near.some((s) => isStatic(s) && s.hits >= 8)
    })
  }

  #newTrack() { this.#pos = null; this.#vel = { x: 0, y: 0 }; this.#direction = 0; this.#history = []; this.#freeSince = null }

  /** Richtung, wenn die letzten Punkte auf einer Wurfparabel liegen, sonst null. */
  #flight(t) {
    let h = this.#history.filter((p) => t - p.t <= this.#p.freeWindow + 0.01)
    if (h.length < 4) h = this.#history.slice(-4)         // wenige Bilder pro Sekunde: die letzten vier aus `window` reichen auch
    if (h.length < 4 || h.at(-1).t - h[0].t < this.#p.freeWindow * 0.8) return null
    const size = h.map((p) => p.size).sort((a, b) => a - b)[h.length >> 1], ts = h.map((p) => p.t - t)
    const { rest: rx, slope: vx } = withoutLine(h.map((p) => p.x), ts)
    const ry = withoutLine(h.map((p) => p.y), ts).rest, sq = withoutLine(ts.map((a) => a * a), ts).rest
    const k = sum(sq, (a, i) => a * ry[i]) / sum(sq, (a) => a * a)
    const error = Math.sqrt(sum(h, (_, i) => rx[i] ** 2 + (ry[i] - k * sq[i]) ** 2) / h.length)
    const fast = Math.abs(vx) >= this.#p.freeSpeed * size && 2 * k >= this.#p.freeGravity * size
    const steep = Math.abs(vx) >= this.#p.steepSpeed * size && 2 * k >= this.#p.steepGravity * size
    if (error > this.#p.freeError * size || 2 * k > this.#p.maxGravity * size || !(fast || steep)) return null
    return { direction: vx > 0 ? 1 : -1, fast }
  }

  #checkSwing(t, x, y, c, size) {
    const h = this.#history
    h.push({ t, x, y, c, size })
    while (h.length > 2 && t - h[0].t > this.#p.window) h.shift()
    if (t - this.#lastEvent > this.#p.carryAfter) this.#carried = true
    const clear = () => h.some((p) => p.c >= this.#p.confFlight)
    if (this.#carried) {                                  // erst zählen, wenn es wirklich fliegt
      this.#lo = this.#hi = x; this.#direction = 0
      const found = this.#flight(t)
      if (!found) { this.#freeSince = null; return }
      const since = this.#freeSince ??= t
      if (t - since >= (found.fast ? this.#p.freeTime : this.#p.steepTime) && clear()) {
        this.#carried = false; this.#freeSince = null
        this.#register(t, x, found.direction)
      }
      return
    }
    this.#lo = Math.min(this.#lo, x); this.#hi = Math.max(this.#hi, x)
    const way = this.#direction !== 1 && x - this.#lo >= this.#p.swing ? 1 : this.#direction !== -1 && this.#hi - x >= this.#p.swing ? -1 : 0
    if (!way) return

    // auch senkrecht: hohe Bälle sind waagerecht langsam
    const speed = Math.max(0, ...h.filter((p) => t - p.t > 0.06).map((p) => Math.hypot(x - p.x, y - p.y) / (t - p.t)))
    if (speed < this.#p.minSpeed) {                             // getragen, nicht geschlagen
      if (way === 1) this.#lo = x - this.#p.swing * 0.9; else this.#hi = x + this.#p.swing * 0.9
      return
    }
    if (clear()) this.#register(t, x, way)                // noch zu unsicher: nächstes Bild abwarten
  }

  #register(t, x, way) {
    this.#direction = way; this.#lo = this.#hi = x
    if (t - this.#lastEvent >= this.#p.minInterval) { this.count++; this.#lastEvent = t; this.events.push(t) }
  }
}
