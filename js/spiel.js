// Teilt das Spiel zwischen Start und Stopp in Ballwechsel und findet die Highlights. Die Ballwechsel wie RunLog in Rallies.swift, die Highlights sind neuer als in der App.
//
// Ein Ballwechsel ist vorbei, wenn das Indiaca lange genug zu sehen war, ohne zu fliegen (es liegt am Boden oder jemand
// hat es in der Hand), oder wenn es länger weg ist als nach einem Ball, der nur kurz aus dem Bild fliegt.

import { apart, findFlights, firstFrom, flightStats, height, median, scale } from "./flug.js"

const SEEN_PAUSE = 3         // Sekunden seit dem letzten Schlag, in denen es zu sehen ist
const UNSEEN_PAUSE = 5       // … und in denen es nicht zu sehen ist
export const SHORTEST = 2    // ein Aufschlag, den niemand annimmt, wird nicht notiert

// Ab wann ein Ball ins Highlight-Video kommt, in Metern gegenüber den übrigen Bällen
const DEEP = 0.5             // unter der üblichen Schlaghöhe, also fast am Boden
const HIGH = 0.5             // über dem üblichen Scheitel
const OFF = 0.5              // mittlerer Abstand zur üblichen Bahn. Wer sehr gleichmäßig spielt, bei dem fällt schon weniger auf
const ODD = 0.7              // Flugdauer und Tempo, 0,7 heißt doppelt oder halb so viel
const NEAR = 8               // so viele Flüge davor und danach sind zum Vergleich da

/** Der Median von drei Werten lässt einzelne Fehlerkennungen nicht zählen. */
const smooth = (p) => p.map((q, i) => ({ t: q.t, x: q.x, y: median(p.slice(Math.max(0, i - 1), i + 2).map((r) => r.y)) }))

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

  /** Auffällige Momente als [von, bis], so viele es eben gibt: Bälle bis fast auf den Boden, sehr hohe Bälle, Flüge deutlich
   *  neben der üblichen Bahn, sehr lange oder kurze Flüge und besonders schnelle Bälle. */
  highlights() {
    const moments = this.moments(), ranges = []
    for (const { from, t } of moments) {
      if (ranges.length && from <= ranges.at(-1)[1]) ranges.at(-1)[1] = Math.max(ranges.at(-1)[1], t + 1.4)
      else ranges.push([from, t + 1.4])
    }
    return ranges
  }

  moments() {
    const hits = this.hits, track = this.#track
    if (hits.length < 5 || track.length < 10) return []
    const meters = scale(track), long = hits.length > 6
    const flights = hits.slice(1).map((t, i) => {
      const own = smooth(this.#between(hits[i], t)), end = smooth(this.#between(t - 0.5, t + 0.3))
      const low = end.reduce((m, p) => p.y > m.y ? p : m, { x: 0, y: -Infinity })
      return { a: hits[i], t, duration: t - hits[i], speed: this.#topSpeed(hits[i], t), low, top: Math.min(Infinity, ...own.map((p) => p.y)) }
    })
    const seen = flights.filter((f) => f.low.y > -Infinity)
    if (!seen.length) return []
    const usual = median(flights.map((f) => f.duration)), speed = Math.max(median(flights.map((f) => f.speed)), 1e-6)
    const middle = median(seen.map((f) => f.low.x)), hand = [true, false].map((left) => { const v = seen.filter((f) => f.low.x < middle === left).map((f) => f.low.y); return v.length ? median(v) : Infinity })
    flights.forEach((f, i) => {
      const near = flights.slice(Math.max(0, i - NEAR), i + NEAR + 1).map((q) => q.top).filter(isFinite)
      f.deep = (f.low.y - hand[f.low.x < middle ? 0 : 1]) * meters
      f.up = near.length && isFinite(f.top) ? (median(near) - f.top) * meters : 0
      // oben aus dem Bild geflogen: Dann sagt nur die Flugzeit, wie hoch
      if (f.top < 0.06 && f.duration < 3) f.up = Math.max(f.up, height(f.duration) - height(usual))
      f.odd = Math.abs(Math.log(f.duration / usual)) + Math.max(0, Math.log(Math.max(f.speed, 1e-6) / speed))
      f.off = 0
    })
    const arcs = findFlights(track, hits)
    for (const way of [1, -1]) {
      const same = arcs.filter((q) => q.way === way)
      if (same.length < 4) continue
      same.forEach((q, i) => {
        const near = same.slice(Math.max(0, i - NEAR / 2), i + NEAR / 2 + 1)
        const typical = q.arc.map((_, k) => ({ x: median(near.map((n) => n.arc[k].x)), y: median(near.map((n) => n.arc[k].y)) }))
        const middle = q.start + q.time / 2, f = flights.find((f) => f.a <= middle && middle < f.t)
        if (f) f.off = Math.max(f.off, apart(q.arc, typical) * meters)
      })
    }
    const drawn = flights.map((f) => f.off).filter(Boolean), off = drawn.length ? Math.min(OFF, Math.max(0.3, 3 * median(drawn))) : OFF
    for (const f of flights) f.why = [f.deep > DEEP && "tief", f.up > HIGH && "hoch", f.off > off && "Bahn", long && f.odd > ODD && "Tempo"].filter(Boolean)
    let best = flights.filter((f) => f.why.length)
    // war kaum etwas auffällig, trotzdem die drei besten zeigen
    if (long && best.length < 3) best = [...flights].sort((a, b) => !!b.why.length - !!a.why.length || b.odd + b.off - a.odd - a.off).slice(0, 3).sort((a, b) => a.t - b.t)
    return best.map((f) => ({ ...f, from: Math.max(Math.min(f.t - 1.8, f.a - 0.6), f.t - 4) }))
  }

  #between(a, b) { return this.#track.slice(firstFrom(this.#track, a), firstFrom(this.#track, b + 1e-6)) }

  /** Höchstes Tempo über je 0,1 s. Der Median von drei Werten lässt einzelne Fehlerkennungen nicht zählen. */
  #topSpeed(a, b) {
    const p = this.#between(a, b), speeds = []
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
