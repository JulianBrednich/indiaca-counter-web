// Rechnet nach einem Ballwechsel aus der Flugbahn aus, wie gespielt wurde. Entspricht FlightStats in FlightStats.swift.
//
// Ein Flug geht von einem Umkehrpunkt zum nächsten. Aufschlag und letzter Ball zählen nicht mit, sie sehen immer anders aus.

const LENGTH = 0.35          // Meter: Diagonale des Kastens um das Indiaca. Aus der Fallbeschleunigung in 20 Testaufnahmen bestimmt
const POINTS = 9             // so viele Punkte je Flug, gleichmäßig über die Zeit
const SHOWN = 24             // so viele Flüge werden zum Zeichnen aufgehoben
const FEWEST = 3             // mit weniger Flügen sagt es nichts aus

const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length
const median = (v) => [...v].sort((a, b) => a - b)[v.length >> 1]
const round = (v, n) => Math.round(v * n) / n

/** Wurf: Die Flugzeit legt die Höhe fest, auch wenn der Ball oben aus dem Bild fliegt. */
const height = (time) => 9.81 * time * time / 8
/** Wie hoch der Flug im Bild über der Linie zwischen Anfang und Ende liegt. */
const bow = ({ arc }) => (arc[0].y + arc[POINTS - 1].y) / 2 - Math.min(...arc.map((p) => p.y))

/** @param track Punkte {t, x, y, size}, alles in Bildbreiten
 *  @param hits Zeitpunkte der Schläge */
export function flightStats(track, hits) {
  const meters = LENGTH / median(track.map((p) => p.size))
  let flights = findFlights(track, hits)
  if (!flights.length) return null
  // Lange Flüge müssen auch hoch sein, sonst fehlt ein Schlag dazwischen. Sehr kurze sind nur ein Teil eines Flugs.
  const usual = median(flights.map((f) => f.time))
  flights = flights.filter((f) => f.time > usual / 2 && (f.time < usual * 1.5 || bow(f) * meters > height(f.time) / 3))
  if (flights.length < FEWEST) return null
  const width = median(flights.map((f) => Math.abs(f.arc[POINTS - 1].x - f.arc[0].x)))
  const times = flights.map((f) => f.time), beat = mean(times)
  const half = (POINTS - 1) / 2, far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
  const speeds = flights.map((f) => (far(f.arc[0], f.arc[half]) + far(f.arc[half], f.arc[POINTS - 1])) * meters / f.time * 3.6)
  const heights = times.map(height)

  // Wie weit liegt jeder Flug neben dem vorigen in dieselbe Richtung? So stört es nicht, wenn ihr langsam wandert.
  const offsets = []
  for (const way of [1, -1]) {
    const same = flights.filter((f) => f.way === way)
    for (let i = 1; i < same.length; i++) {
      const d = mean(same[i].arc.map((p, k) => (p.x - same[i - 1].arc[k].x) ** 2 + (p.y - same[i - 1].arc[k].y) ** 2))
      offsets.push(Math.min(1, Math.sqrt(d) / width))
    }
  }
  const rhythm = Math.sqrt(mean(times.map((t) => (t - beat) ** 2))) / beat
  const spread = (mean(offsets) + rhythm) / 2
  const step = Math.max(1, flights.length / SHOWN), shown = Array.from({ length: Math.min(SHOWN, flights.length) }, (_, i) => flights[Math.floor(i * step)])
  return {
    evenness: Math.round(100 / (1 + (spread / 0.35) ** 2)),   // Prozent
    speed: round(mean(speeds), 10), topSpeed: round(Math.max(...speeds), 10),                 // km/h
    height: round(mean(heights), 100), topHeight: round(Math.max(...heights), 100),           // Meter über den Händen
    distance: round(width * meters, 10), beat: round(beat, 100),                              // Meter, Sekunden
    arcs: shown.map((f) => f.arc.flatMap((p) => [Math.round(p.x * 1000), Math.round(p.y * 1000)])),
  }
}

function findFlights(track, hits) {
  const first = (t) => { let lo = 0, hi = track.length; while (lo < hi) { const m = (lo + hi) >> 1; if (track[m].t >= t) hi = m; else lo = m + 1 } return lo }
  const unseen = (i) => i >= 0 && i < track.length - 1 && track[i + 1].t - track[i].t > 0.25
  // Umkehrpunkt nach jedem Schlag: so weit fliegt es in diese Richtung
  const turns = hits.slice(1).map((end, k) => {
    const a = first(hits[k]), b = first(end + 1e-6)
    if (b - a < 2) return null
    const back = first(hits[k] - 0.1), way = Math.sign(back < a ? track[a].x - track[back].x : track[Math.min(b - 1, first(hits[k] + 0.1))].x - track[a].x)
    let i = a
    for (let j = a; j < b; j++) if (way * track[j].x > way * track[i].x) i = j
    return { i, way }
  })
  const flights = []
  for (let k = 1; k < turns.length; k++) {
    const from = turns[k - 1], to = turns[k]
    if (!from || !to || to.i - from.i < 4) continue
    const p = track.slice(from.i, to.i + 1), start = p[0].t, time = p.at(-1).t - start
    const gap = p.slice(1).reduce((m, q, i) => Math.max(m, q.t - p[i].t), 0)
    if (time < 0.25 || time > 3 || gap > 0.4 || to.way * (p.at(-1).x - p[0].x) < 0.05) continue      // zu lange nicht gesehen oder ein Schlag fehlt
    if (unseen(from.i - 1) || unseen(from.i) || unseen(to.i - 1) || unseen(to.i)) continue              // dann ist der Umkehrpunkt geraten
    let j = 0
    const arc = Array.from({ length: POINTS }, (_, n) => {
      const t = start + time * n / (POINTS - 1)
      while (j < p.length - 2 && p[j + 1].t < t) j++
      const a = p[j], b = p[j + 1], s = Math.min(1, (t - a.t) / (b.t - a.t))
      return { x: a.x + s * (b.x - a.x), y: a.y + s * (b.y - a.y) }
    })
    flights.push({ time, way: to.way, arc })
  }
  return flights
}
