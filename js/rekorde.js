// Rechnet aus Sessions die Rekorde pro Spieler und pro Team aus. Gleicher Name, egal ob groß oder klein, ist derselbe Spieler.

const same = (name) => name.trim().toLowerCase()

/** Liefert {players: [{name, best, rallies, teams}], teams: [{names, best, rallies}]}, die Besten zuerst. best = {length, date, session, mates}. */
export function records(sessions) {
  const players = new Map(), teams = new Map()
  for (const s of [...sessions].sort((a, b) => a.created - b.created)) {
    const names = [...new Map(s.players.map((p) => [same(p), p])).entries()].sort(([a], [b]) => a.localeCompare(b, "de"))
    if (!names.length || !s.rallies.length) continue
    const top = s.rallies.reduce((a, r) => r.length > a.length ? r : a)
    const id = JSON.stringify(names.map(([k]) => k))
    if (!teams.has(id)) teams.set(id, { id, keys: names.map(([k]) => k), rallies: 0, best: null })
    const enter = (entry) => { entry.rallies += s.rallies.length; if (!entry.best || top.length > entry.best.length) entry.best = { length: top.length, date: top.date, session: s } }
    enter(teams.get(id))
    for (const [k, name] of names) {
      if (!players.has(k)) players.set(k, { key: k, rallies: 0, best: null })
      const p = players.get(k)
      p.name = name; enter(p)
    }
  }
  const order = (map) => [...map.values()].sort((a, b) => b.best.length - a.best.length)
  const name = (k) => players.get(k).name
  for (const t of teams.values()) t.names = t.keys.map(name)
  for (const p of players.values()) {
    p.teams = order(teams).filter((t) => t.keys.includes(p.key)).map((t) => ({ ...t, mates: t.names.filter((_, i) => t.keys[i] !== p.key) }))
    p.best.mates = p.best.session.players.filter((n) => same(n) !== p.key)
  }
  return { players: order(players), teams: order(teams).filter((t) => t.keys.length > 1) }
}
