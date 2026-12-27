// Teilt das Spiel zwischen Start und Stopp in Ballwechsel und findet die Highlights. Entspricht RunLog in Rallies.swift.
//
// Ein Ballwechsel ist vorbei, wenn das Indiaca lange genug zu sehen war, ohne zu fliegen (es liegt am Boden oder jemand
// hat es in der Hand), oder wenn es länger weg ist als nach einem Ball, der nur kurz aus dem Bild fliegt.

import { flightStats } from "./flug.js"

const SEEN_PAUSE = 3         // Sekunden seit dem letzten Schlag, in denen es zu sehen ist
const UNSEEN_PAUSE = 5       // … und in denen es nicht zu sehen ist
export const SHORTEST = 2    // ein Aufschlag, den niemand annimmt, wird nicht notiert

export class RunLog {
  hits = []              // Zeitpunkte der Schläge des laufenden oder letzten Ballwechsels
  isOpen = false
  #track = []; #place = null; #time = 0; #seen = 0; #unseen = 0

  get rally() { return this.hits.length }

  /** @param all alle Erkennungen im Bild. Ein liegendes Indiaca wählt der Zähler nach kurzer Zeit nicht mehr aus.
   *  Liefert den Ballwechsel, wenn er gerade zu Ende ging, sonst null. */
  update(t, d, all, aspect, hit) {
    const step = t - this.#time, p = this.#place
    this.#time = t
    const visible = !!d || (!!p && all.some((q) => Math.hypot(q.x - p.x, (q.y - p.y) * aspect) < 0.04))
    if (d) this.#place = d
    if (hit) {
      if (!this.isOpen) { this.isOpen = true; this.hits = []; this.#track = [] }
      this.hits.push(t); this.#seen = this.#unseen = 0
    } else if (this.isOpen) {
      if (visible) this.#seen += step; else this.#unseen += step
    }
    if (this.isOpen && d) this.#track.push({ t, x: d.x, y: d.y * aspect, size: Math.hypot(d.w, d.h * aspect) })
    return this.#seen >= SEEN_PAUSE || this.#unseen >= UNSEEN_PAUSE ? this.close() : null
  }

  close() {
    if (!this.isOpen) return null
    this.isOpen = false; this.#seen = this.#unseen = 0
    const hits = this.hits
    return hits.length < SHORTEST ? null : { id: crypto.randomUUID(), date: Date.now(), length: hits.length, duration: hits.at(-1) - hits[0], flight: flightStats(this.#track, hits) }
  }

  /** Auffällige Momente als [von, bis]: sehr lange oder kurze Flüge und besonders schnelle Bälle, verglichen mit dem Rest. */
  highlights(limit = 5) {
    const hits = this.hits, flights = hits.slice(1).map((t, i) => ({ t, duration: t - hits[i], speed: this.#topSpeed(hits[i], t) }))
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
      if (dt > 0.05) speeds.push(Math.hypot(q.x - p[j].x, q.y - p[j].y) / dt)
    }
    let top = 0
    for (let i = 2; i < speeds.length; i++) top = Math.max(top, speeds.slice(i - 2, i + 1).sort((x, y) => x - y)[1])
    return top
  }
}
