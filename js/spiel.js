// Teilt das Spiel zwischen Start und Stopp in Ballwechsel und findet die Highlights. Entspricht RunLog in Rallies.swift.

const PAUSE = 3          // Sekunden ohne Schlag: Ballwechsel vorbei
const SHORTEST = 2       // ein Aufschlag, den niemand annimmt, wird nicht notiert

export class RunLog {
  rally = 0              // läuft gerade, oder der letzte
  rallies = []           // Zeitpunkte der Schläge
  #open = false
  #track = []

  /** Liefert den Ballwechsel, wenn er gerade zu Ende ging, sonst null. */
  update(t, d, hit) {
    let finished = null
    if (this.#open && t - this.rallies.at(-1).at(-1) > PAUSE) finished = this.close()
    if (d) this.#track.push({ t, x: d.x, y: d.y })
    if (hit) {
      if (!this.#open) { this.#open = true; this.rally = 0; this.rallies.push([]) }
      this.rally++
      this.rallies.at(-1).push(t)
    }
    return finished
  }

  close() {
    if (!this.#open) return null
    this.#open = false
    const hits = this.rallies.at(-1)
    return hits.length < SHORTEST ? null : { id: crypto.randomUUID(), date: Date.now(), length: hits.length, duration: hits.at(-1) - hits[0] }
  }

  /** Auffällige Momente als [von, bis]: sehr lange oder kurze Flüge und besonders schnelle Bälle, verglichen mit dem Rest. */
  highlights(limit = 5) {
    const flights = this.rallies.flatMap((hits) => hits.slice(1).map((t, i) => ({ t, duration: t - hits[i], speed: this.#topSpeed(hits[i], t) })))
    if (flights.length < 6) return []
    const median = (v) => v.sort((a, b) => a - b)[v.length >> 1]
    const usual = median(flights.map((f) => f.duration)), speed = Math.max(median(flights.map((f) => f.speed)), 1e-6)
    const ranked = flights
      .map((f) => ({ t: f.t, score: Math.abs(Math.log(f.duration / usual)) + Math.max(0, Math.log(Math.max(f.speed, 1e-6) / speed)) }))
      .sort((a, b) => b.score - a.score)
    // war nichts wirklich auffällig, trotzdem die drei besten zeigen
    const best = ranked.slice(0, Math.max(3, Math.min(limit, ranked.filter((f) => f.score > 0.4).length)))
    const ranges = []
    for (const t of best.map((f) => f.t).sort((a, b) => a - b)) {
      if (ranges.length && t - 1.8 <= ranges.at(-1)[1]) ranges.at(-1)[1] = t + 1.4
      else ranges.push([t - 1.8, t + 1.4])
    }
    return ranges
  }

  /** Höchstes Tempo über je 0,1 s. Der Median von drei Werten lässt einzelne Fehlerkennungen nicht zählen. */
  #topSpeed(a, b) {
    const p = this.#track.filter((q) => q.t >= a && q.t <= b), speeds = []
    let j = 0
    for (const q of p) {
      while (q.t - p[j].t > 0.1) j++
      const dt = q.t - p[j].t
      if (dt > 0.05) speeds.push(Math.hypot(q.x - p[j].x, (q.y - p[j].y) * 9 / 16) / dt)
    }
    let top = 0
    for (let i = 2; i < speeds.length; i++) top = Math.max(top, speeds.slice(i - 2, i + 1).sort((x, y) => x - y)[1])
    return top
  }
}
