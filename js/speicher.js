// Dauerhafter Speicher im Browser: Sessions im localStorage, Videos und Testaufnahmen in IndexedDB.

import { updated } from "./flug.js"

// MARK: Sessions

const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback } catch { return fallback } }
export const setting = (key, fallback) => read("indiaca." + key, fallback)
export const setSetting = (key, value) => localStorage.setItem("indiaca." + key, JSON.stringify(value))

export class SessionStore {
  sessions = setting("sessions", []).map((s) => ({ ...s, rallies: s.rallies.map((r) => r.flight ? { ...r, flight: updated(r.flight) } : r) }))
  activeID = setting("session", null)
  freeBest = setting("rekord", 0)             // ohne Session
  onChange = null                             // nach jeder Änderung an einer Session

  get active() { return this.sessions.find((s) => s.id === this.activeID) ?? null }
  get best() { return this.active ? best(this.active) : this.freeBest }

  activate(id) { this.activeID = id; setSetting("session", id) }
  save(session) {
    const i = this.sessions.findIndex((s) => s.id === session.id)
    if (i < 0) this.sessions.unshift(session); else this.sessions[i] = session
    this.#write()
  }
  delete(id) {
    this.sessions = this.sessions.filter((s) => s.id !== id)
    if (this.activeID === id) this.activate(null)
    this.#write()
  }
  /** Ist der Speicher des Browsers voll, fallen die Flugbahnen der ältesten Ballwechsel weg. Die Zahlen bleiben. */
  #write() {
    while (true) {
      try { setSetting("sessions", this.sessions); break }
      catch (error) {
        const drawn = this.sessions.flatMap((s) => s.rallies).filter((r) => r.flight?.arcs.length).sort((a, b) => a.date - b.date)
        if (!drawn.length) throw error
        const old = new Set(drawn.slice(0, Math.ceil(drawn.length / 4)).map((r) => r.id))
        this.sessions = this.sessions.map((s) => ({ ...s, rallies: s.rallies.map((r) => old.has(r.id) ? { ...r, flight: { ...r.flight, arcs: [] } } : r) }))
      }
    }
    this.onChange?.()
  }
  add(rally) {
    const s = this.active
    if (s) this.save({ ...s, rallies: [...s.rallies, rally] })
    else if (rally.length > this.freeBest) this.setFreeBest(rally.length)
  }
  setFreeBest(n) { this.freeBest = n; setSetting("rekord", n) }
}

export const newSession = () => ({ id: crypto.randomUUID(), created: Date.now(), name: "", players: ["", ""], rallies: [] })
export const best = (s) => Math.max(0, ...s.rallies.map((r) => r.length))
export const average = (s) => s.rallies.length ? s.rallies.reduce((a, r) => a + r.length, 0) / s.rallies.length : 0
export const dayTitle = (s) => "Spiel vom " + new Date(s.created).toLocaleDateString("de-DE", { day: "numeric", month: "long" })
export const title = (s) => s.name || dayTitle(s)

// MARK: IndexedDB

const wait = (request) => new Promise((ok, no) => { request.onsuccess = () => ok(request.result); request.onerror = () => no(request.error) })
let opened
function base() {
  return opened ??= new Promise((ok, no) => {
    const r = indexedDB.open("indiaca", 1)
    r.onupgradeneeded = () => { r.result.createObjectStore("aufnahmen", { keyPath: "id" }); r.result.createObjectStore("teile") }
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error)
  })
}
const store = async (name, mode = "readonly") => (await base()).transaction(name, mode).objectStore(name)
const all = (id) => IDBKeyRange.bound([id, 0], [id, Infinity])

// Videos liegen in Teilen da, die schon während der Aufnahme geschrieben werden. So füllen sie nicht den Arbeitsspeicher.
export const putPart = async (id, i, blob) => wait((await store("teile", "readwrite")).put(blob, [id, i]))
export const loadVideo = async (id, type) => new Blob(await wait((await store("teile")).getAll(all(id))), { type })
export const clearFilms = async () => wait((await store("teile", "readwrite")).delete(IDBKeyRange.bound(["film"], ["film\uffff"])))       // die nur vorübergehend da sind
export const deleteVideo = async (id) => wait((await store("teile", "readwrite")).delete(all(id)))

export const saveRecording = async (r) => wait((await store("aufnahmen", "readwrite")).put(r))
export const loadRecordings = async () => (await wait((await store("aufnahmen")).getAll())).sort((a, b) => b.id.localeCompare(a.id))
export const deleteRecording = async (id) => { await deleteVideo(id); await wait((await store("aufnahmen", "readwrite")).delete(id)) }

/** Weniger als 1 GB frei? */
export async function isFull() {
  const { quota, usage } = await navigator.storage?.estimate?.() ?? {}
  return quota ? quota - usage < 1e9 : false
}
