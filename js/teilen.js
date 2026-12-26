// Veröffentlicht Sessions, bei denen Teilen an ist, und lädt alle geteilten. Nur Namen und Zahlen, nie Videos.
import { ONLINE } from "./online.js"
import { setSetting, setting } from "./speicher.js"

const { project, key, base } = ONLINE           // base nur zum Testen
const LOGIN = base ?? "https://identitytoolkit.googleapis.com", TOKEN = base ?? "https://securetoken.googleapis.com"
const DATA = `${base ?? "https://firestore.googleapis.com"}/v1/projects/${project}/databases/(default)/documents`
export const canShare = !!project

async function call(url, method, body, token) {
  const answer = await fetch(url, { method, body: body && JSON.stringify(body), headers: { "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) } })
  const data = await answer.json().catch(() => null)
  if (!answer.ok) throw Object.assign(new Error((data?.error ?? data?.[0]?.error)?.message ?? "Fehler " + answer.status), { status: answer.status })
  return data
}

/** Jedes Gerät bekommt beim ersten Teilen eine namenlose Kennung. Nur mit ihr lassen sich seine Sessions ändern. */
async function login() {
  const known = setting("konto", null)
  if (known && known.until > Date.now() + 60_000) return known
  let a
  if (known) { const r = await call(`${TOKEN}/v1/token?key=${key}`, "POST", { grant_type: "refresh_token", refresh_token: known.refresh }); a = { id: r.user_id, token: r.id_token, refresh: r.refresh_token, until: Date.now() + 1000 * r.expires_in } }
  else { const r = await call(`${LOGIN}/v1/accounts:signUp?key=${key}`, "POST", { returnSecureToken: true }); a = { id: r.localId, token: r.idToken, refresh: r.refreshToken, until: Date.now() + 1000 * r.expiresIn } }
  setSetting("konto", a)
  return a
}

const text = (v) => ({ stringValue: v })
const pack = (s) => ({ name: text(s.name.slice(0, 60)), created: { integerValue: String(Math.round(s.created)) }, players: text(JSON.stringify(s.players.slice(0, 12).map((p) => p.slice(0, 40)))),
                       rallies: text(JSON.stringify(s.rallies.map((r) => [r.length, Math.round(r.duration * 10) / 10, Math.round(r.date)]))) })
/** Fremde Daten: nur übernehmen, was die erwartete Form hat. */
function unpack({ name, fields: f }) {
  try {
    const players = JSON.parse(f.players.stringValue).filter((p) => typeof p === "string" && p.trim()).map((p) => p.trim().slice(0, 40))
    const rallies = JSON.parse(f.rallies.stringValue).filter((r) => Array.isArray(r) && r.length === 3 && r.every(Number.isFinite) && r[0] > 0).map(([length, duration, date]) => ({ length, duration, date }))
    return rallies.length ? { id: name.split("/").at(-1), name: String(f.name.stringValue).slice(0, 60), created: Number(f.created.integerValue), players, rallies } : null
  } catch { return null }
}

let running = null, again = false
/** Gleicht den Online-Stand mit den eigenen Sessions ab. Ohne Internet bleibt alles liegen bis zum nächsten Mal. */
export function sync(store) {
  if (!canShare) return
  if (running) { again = true; return running }
  return running = (async () => {
    do {
      again = false
      const sent = setting("geteilt", {}), shared = store.sessions.filter((s) => s.share && s.rallies.length)
      for (const s of shared) {
        const fields = pack(s), state = JSON.stringify(fields)
        if (sent[s.id] === state) continue
        const { id, token } = await login()
        try { await call(`${DATA}/sessions/${s.id}`, "PATCH", { fields: { ...fields, owner: text(id) } }, token) }
        catch (e) { if (e.status !== 403) throw e; console.warn("Teilen abgelehnt:", s.id); continue }        // die anderen nicht aufhalten
        sent[s.id] = state; setSetting("geteilt", sent)
      }
      for (const id of Object.keys(sent)) if (!shared.some((s) => s.id === id)) {
        const { token } = await login()
        await call(`${DATA}/sessions/${id}`, "DELETE", null, token).catch((e) => { if (e.status !== 403 && e.status !== 404) throw e })      // ist schon weg
        delete sent[id]; setSetting("geteilt", sent)
      }
    } while (again)
  })().catch((error) => console.warn("Teilen:", error.message)).finally(() => { running = null })
}

/** Die neuesten geteilten Sessions von allen. */
export async function loadShared() {
  const query = { structuredQuery: { from: [{ collectionId: "sessions" }], orderBy: [{ field: { fieldPath: "created" }, direction: "DESCENDING" }], limit: 500 } }
  return (await call(DATA + ":runQuery", "POST", query)).filter((r) => r.document).map((r) => unpack(r.document)).filter(Boolean)
}
