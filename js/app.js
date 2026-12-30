// Oberfläche. Entspricht ContentView, SessionViews und TestViews der App.
import { CAMERAS, availableCameras } from "./kamera.js"
import { CounterModel } from "./modell.js"
import { records } from "./rekorde.js"
import { canShare, loadShared, sync } from "./teilen.js"
import { average, best, dayTitle, loadVideo, newSession, title } from "./speicher.js"

const $ = (id) => document.getElementById(id)
const model = new CounterModel($("quelle"), $("bild"), scheduleRender)
globalThis.indiaca = model                  // zum Nachsehen in der Konsole

// MARK: Bausteine

/** h("div", {class: "a", onclick: f}, "Text", andereElemente…) */
function h(tag, props = {}, ...children) {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v)
    else if (k in e && k !== "list") e[k] = v
    else if (v !== false && v != null) e.setAttribute(k, v)
  }
  e.className = props.class ?? ""
  e.append(...children.flat().filter((c) => c != null && c !== false))
  return e
}
function icon(name) {
  const e = document.createElementNS("http://www.w3.org/2000/svg", "svg"), u = document.createElementNS("http://www.w3.org/2000/svg", "use")
  e.setAttribute("class", "symbol"); e.setAttribute("aria-hidden", "true"); u.setAttribute("href", "#" + name); e.append(u)
  return e
}
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`
const day = (d) => new Date(d).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" })
const number = (v, digits = 0) => v.toLocaleString("de-DE", { minimumFractionDigits: digits, maximumFractionDigits: digits })
const tint = (percent) => percent >= 70 ? "gruen" : percent >= 45 ? "gelb" : "orange"
const time = (d) => new Date(d).toLocaleTimeString("de-DE", { timeStyle: "short" })
function setText(id, text) { const e = $(id); if (e.textContent !== text) e.textContent = text }

// MARK: Hauptansicht

let queued = false
function scheduleRender() { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; render() }) } }

let shownRally = null, shownCount = 0, shownResult = null, shownState = null
function render() {
  const m = model, films = m.testMode || m.films, busy = m.isSaving || m.exporting !== null
  document.body.classList.toggle("laeuft", m.isRunning)
  document.body.classList.toggle("test", m.testMode)
  $("bild").classList.toggle("gespiegelt", m.isMirrored)

  if (m.count !== shownCount) {
    setText("zahl", String(m.count)); $("zahl").setAttribute("aria-label", m.count + " Schläge")
    if (m.count > shownCount) { $("zahl").classList.remove("neu"); void $("zahl").offsetWidth; $("zahl").classList.add("neu") }
    shownCount = m.count
  }
  setText("rekord-text", m.isRecord ? "Neuer Rekord" : "Rekord " + m.best)
  $("rekord").classList.toggle("gold", m.isRecord)
  setText("session-text", m.store.active ? title(m.store.active) : "Spiel wählen")
  $("session").disabled = m.isRunning || busy

  $("punkt").classList.toggle("an", !!m.current); $("punkt").hidden = m.isSaving; $("warten").hidden = !m.isSaving && !!m.engine
  setText("status-text", m.isSaving ? "Wird gespeichert" : !m.engine ? "Modell wird geladen" : m.current ? "Indiaca erkannt" : "Suche Indiaca")
  $("filmt").hidden = !(m.isRunning && films); setText("dauer", clock(m.runTime))

  $("start").disabled = !(m.isRunning || m.canStart)
  $("start").setAttribute("aria-label", m.isRunning ? "Stopp" : "Start")
  $("start").classList.toggle("rot", films)
  for (const b of document.querySelectorAll("#knoepfe button")) b.disabled = m.isRunning || busy
  $("video").classList.toggle("rot", m.films); $("video").setAttribute("aria-label", m.films ? "Filmen ist an" : "Filmen ist aus")
  $("video").querySelector("use").setAttribute("href", m.films ? "#s-video" : "#s-video-aus")
  $("ton").setAttribute("aria-label", m.soundOn ? "Ton aus" : "Ton an")
  $("ton").querySelector("use").setAttribute("href", m.soundOn ? "#s-ton" : "#s-ton-aus")

  if (m.lastRally !== shownRally) { shownRally = m.lastRally; renderSummary() }
  $("meldung").hidden = !m.message; setText("meldung", m.message ?? "")
  const state = m.result && [m.result.file.name, !!m.result.reel, m.exporting !== null].join()
  if (state !== shownState || m.result !== shownResult) { shownState = state; shownResult = m.result; renderResult() }
  if (m.exporting !== null) setText("anteil", `Highlights werden erstellt, ${Math.round(100 * m.exporting)} %`)
  if (m.toRate) { const r = m.toRate; m.toRate = null; openSheet(() => ratingView(r, true)) }
}

/** Nach einem Ballwechsel: wie gespielt wurde. Verschwindet mit dem nächsten Aufschlag. */
function renderSummary() {
  const r = shownRally, f = r?.flight, card = $("bilanz")
  card.hidden = !f; card.replaceChildren()
  if (!f) return
  const value = (text, name, tint = "") => h("span", {}, h("b", { class: tint }, text), h("small", {}, name))
  card.append(value(f.evenness + " %", "gleichmäßig", tint(f.evenness)), value(number(f.speed) + " km/h", "Tempo"), value(number(f.height, 1) + " m", "Höhe"), icon("s-weiter"))
  card.onclick = () => openSheet(() => rallyView(r))
}

function renderResult() {
  const r = shownResult, card = $("ergebnis")
  card.hidden = !r; card.replaceChildren()
  if (!r) return
  const busy = model.exporting !== null
  card.append(
    ...(!r.highlights.length ? [h("span", { class: "blass" }, "Zu kurz für Highlights")] : [
      h("button", { "aria-label": "Highlights ansehen", disabled: busy, onclick: () => playHighlights(r) }, icon("s-start")),
      busy ? h("span", { id: "anteil", class: "fett" })
        : r.reel ? h("button", { class: "fett gruen", onclick: () => share([r.reel]) }, icon("s-teilen"), "Highlights sichern")
        : h("button", { class: "fett", onclick: () => model.makeReel() }, icon("s-sterne"), "Highlights erstellen")]),
    h("button", { class: "fett", disabled: busy, onclick: () => share([r.file]) }, icon("s-film"), "Ganzes Video sichern"),
    h("button", { class: "blass", "aria-label": "Schließen", disabled: busy, onclick: () => model.closeResult() }, icon("s-x")))
}

/** Über das Teilen-Menü lässt sich ein Video in Fotos sichern. Am Rechner wird es heruntergeladen. */
async function share(files) {
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files })) {
    try { await navigator.share({ files }) } catch (error) { if (error.name !== "AbortError") { model.message = "Teilen hat nicht geklappt: " + error.message; render() } }
    return
  }
  for (const file of files) {
    const url = URL.createObjectURL(file)
    h("a", { href: url, download: file.name }).click()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
}

function playHighlights({ file, highlights }) {
  const url = URL.createObjectURL(file), v = h("video", { src: url, controls: true, playsInline: true, muted: true })
  const box = h("dialog", { class: "film" }, v, h("button", { class: "rund glas zu", "aria-label": "Schließen", onclick: () => box.close() }, icon("s-x")))
  let i = 0
  const go = () => { v.currentTime = highlights[i][0]; v.play().catch(() => {}) }
  v.onloadedmetadata = go
  v.ontimeupdate = () => {
    if (v.seeking || v.paused || i >= highlights.length || v.currentTime < highlights[i][1]) return
    if (++i < highlights.length) go(); else { v.pause(); i = 0; v.onplay = () => { v.onplay = null; go() } }
  }
  box.onclose = () => { v.pause(); v.removeAttribute("src"); v.load(); URL.revokeObjectURL(url); box.remove() }
  document.body.append(box); box.showModal()
}

// MARK: Menüs

function openMenu(button, items) {
  closeMenu()
  const menu = h("div", { id: "menue", class: "glas", role: "menu" }, items.filter(Boolean).map(({ text, symbol, checked, action }) =>
    h("button", { role: "menuitem", onclick: () => { closeMenu(); action() } }, h("span", { class: "haken" }, checked ? icon("s-haken") : ""), h("span", {}, text), symbol ? icon(symbol) : null)))
  document.body.append(menu); button.setAttribute("aria-expanded", "true")
  menu.querySelector("button").focus({ preventScroll: true })
}
function closeMenu() { $("menue")?.remove(); document.querySelectorAll("[aria-expanded]").forEach((b) => b.removeAttribute("aria-expanded")) }
addEventListener("pointerdown", (e) => { if ($("menue") && !e.target.closest("#menue, [aria-expanded]")) closeMenu() })
addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu() })
const toggleMenu = (id, items) => $(id).addEventListener("click", async () => $(id).hasAttribute("aria-expanded") ? closeMenu() : openMenu($(id), await items()))

toggleMenu("kamera", async () => (await availableCameras()).map((c) => ({ text: CAMERAS[c], checked: c === model.camera && !model.isVideo, action: () => model.use(c) })))
toggleMenu("mehr", () => [
  { text: "Testmodus", symbol: "s-test", checked: model.testMode, action: () => model.toggle("testMode", "testmodus") },
  model.testMode && { text: "Testaufnahmen", symbol: "s-liste", action: () => openSheet(recordingList) },
  { text: "Spiele", symbol: "s-leute", action: () => openSheet(sessionList) },
  canShare && { text: "Rekorde von allen", symbol: "s-pokal", action: openRecords },
  { text: "Video auswerten", symbol: "s-film", action: () => $("datei").click() },
  !isInstalled() && { text: "Als App installieren", symbol: "s-teilen", action: () => openSheet(installView) },
])
$("start").onclick = () => model.toggleRun()
$("video").onclick = () => model.toggle("films", "filmen")
$("ton").onclick = () => model.toggle("soundOn", "ton")
$("session").onclick = () => openSheet(sessionList)
$("meldung").onclick = () => model.dismissMessage()
$("datei").onchange = (e) => { const [file] = e.target.files; e.target.value = ""; if (file) model.analyse(file) }

// MARK: Blätter

const sheet = $("blatt")
let pages = []                               // Funktionen, die eine Seite bauen
/** Eine Seite ist {title, left, right, body}. */
function showPage() {
  const p = pages.at(-1)()
  if (!p) { goBack(); return }
  const left = p.left ?? (pages.length > 1 ? h("button", { "aria-label": "Zurück", onclick: goBack }, icon("s-zurueck")) : h("span"))
  sheet.replaceChildren(h("header", {}, left, h("h2", {}, p.title), p.right ?? h("span")), h("div", { class: "inhalt" }, p.body))
}
function openSheet(page) { pages = [page]; showPage(); if (!sheet.open) sheet.showModal() }
function push(page) { pages.push(page); showPage() }
function goBack() { pages.pop(); if (pages.length) showPage(); else sheet.close() }
const closeSheet = () => sheet.close()
sheet.onclose = () => { pages = []; sheet.replaceChildren(); render() }
sheet.onclick = (e) => { if (e.target === sheet && !sheet.querySelector("input, textarea")) closeSheet() }
const done = () => h("button", { class: "fett", onclick: closeSheet }, "Fertig")
const group = (heading, ...rows) => h("section", {}, heading ? h("h3", {}, heading) : null, h("div", { class: "gruppe" }, rows.flat()))
const fact = (name, value) => h("div", { class: "zeile" }, h("span", {}, name), h("span", { class: "wert" }, value))

function confirmDelete(question, action) {
  const box = h("dialog", { class: "frage" }, h("p", {}, question),
    h("button", { class: "gefahr", onclick: () => { box.close(); action() } }, "Löschen"), h("button", { onclick: () => box.close() }, "Abbrechen"))
  box.onclose = () => box.remove()
  document.body.append(box); box.showModal()
}

function installView() {
  const apple = /iPhone|iPad/.test(navigator.userAgent)
  return { title: "Als App installieren", right: done(), body: group(null, h("div", { class: "zeile text" }, apple
    ? "Tippe in Safari auf Teilen und dann auf „Zum Home-Bildschirm“. Dann läuft der Zähler im Vollbild, auch ohne Internet, und Safari löscht deine Spiele nicht nach ein paar Wochen ohne Besuch."
    : "Öffne das Menü deines Browsers und wähle „App installieren“ oder „Zum Startbildschirm hinzufügen“. Dann läuft der Zähler im Vollbild und auch ohne Internet.")) }
}

// MARK: Sessions

function sessionList() {
  const store = model.store
  const row = (name, detail, record, active, action, more) => h("button", { class: "zeile", onclick: action },
    h("span", { class: "auswahl" + (active ? " an" : ""), role: "img", "aria-label": active ? "aktiv" : "nicht aktiv" }, active ? icon("s-haken") : ""),
    h("span", { class: "titel" }, h("b", {}, name), detail ? h("small", {}, detail) : null),
    record ? h("span", { class: "wert", "aria-label": "Rekord " + record }, icon("s-pokal"), record) : null, more ? icon("s-weiter") : null)
  return {
    title: "Spiele", right: done(),
    left: h("button", { "aria-label": "Neues Spiel", onclick: () => push(() => sessionForm({ ...newSession(), share: canShare }, true)) }, icon("s-plus")),
    body: [
      group(null, row("Ohne Spiel", "Nur der Rekord wird gemerkt", store.freeBest, !store.active, () => { store.activate(null); closeSheet() }),
        store.freeBest > 0 && !store.active ? h("button", { class: "zeile gefahr", onclick: () => confirmDelete("Rekord ohne Spiel löschen?", () => { store.setFreeBest(0); showPage() }) }, "Rekord löschen") : []),
      group("Spiele", store.sessions.length
        ? store.sessions.map((s) => row(title(s), s.players.join(", "), best(s), s.id === store.activeID, () => push(() => sessionView(s.id)), true))
        : h("div", { class: "zeile text" }, "Lege ein Spiel an, um alle Ballwechsel zu notieren.")),
    ],
  }
}

function sessionView(id) {
  const store = model.store, s = store.sessions.find((s) => s.id === id)
  if (!s) return null
  const top = best(s)
  return {
    title: title(s), right: h("button", { onclick: () => push(() => sessionForm(structuredClone(s), false)) }, "Bearbeiten"),
    body: [
      group(null, s.players.length ? fact("Spieler", s.players.join(", ")) : [], canShare ? fact("Öffentlich geteilt", s.share ? "Ja" : "Nein") : [], fact("Rekord", top), fact("Ballwechsel", s.rallies.length),
        fact("Durchschnitt", average(s).toLocaleString("de-DE", { maximumFractionDigits: 1 })),
        s.rallies.some((r) => r.flight) ? fact("Gleichmäßigster", Math.max(...s.rallies.map((r) => r.flight?.evenness ?? 0)) + " %") : [],
        store.activeID !== id ? h("button", { class: "zeile blau", onclick: () => { store.activate(id); closeSheet() } }, "Dieses Spiel fortsetzen") : []),
      s.rallies.length > 1 ? group(null, h("div", { class: "balken", role: "img", "aria-label": "Länge aller Ballwechsel" },
        s.rallies.map((r) => h("i", { class: r.length === top ? "hoechster" : "", style: `height:${100 * r.length / top}%` })))) : null,
      group("Ballwechsel", s.rallies.length ? s.rallies.toReversed().map((r) => h("div", { class: "zeile" },
        h(r.flight ? "button" : "div", { class: "ballwechsel", onclick: () => r.flight && push(() => rallyView(r)) },
          h("b", { class: "schlaege" }, r.length), r.length === top ? icon("s-pokal") : null, h("span", { class: "wert" }, `${clock(r.duration)} min`), h("span", { class: "blass" }, time(r.date)), r.flight ? icon("s-weiter") : null),
        h("button", { class: "blass", "aria-label": `Ballwechsel mit ${r.length} Schlägen löschen`, onclick: () => confirmDelete(`Ballwechsel mit ${r.length} Schlägen löschen?`, () => {
          store.save({ ...s, rallies: s.rallies.filter((x) => x.id !== r.id) }); showPage() }) }, icon("s-x"))))
        : h("div", { class: "zeile text" }, "Noch keine Ballwechsel")),
      group(null, h("button", { class: "zeile gefahr", onclick: () => confirmDelete(`„${title(s)}“ mit allen Ballwechseln löschen?`, () => { store.delete(id); goBack() }) }, "Spiel löschen")),
    ],
  }
}

/** Flugbahnen und Werte eines Ballwechsels. */
function rallyView(r) {
  const f = r.flight, p = f.evenness
  const word = p >= 85 ? "wie ein Uhrwerk" : p >= 70 ? "sehr gleichmäßig" : p >= 45 ? "wechselhaft" : "chaotisch"
  const row = (name, value, top) => h("div", { class: "zeile" }, h("span", {}, name), h("span", { class: "wert" }, top ? "höchstens " + top : ""), h("b", { class: "zahlwert" }, value))
  return { title: `${r.length} Schläge`, right: done(), body: [
    group(null, f.arcs.length ? [flightPaths(f.arcs), h("div", { class: "legende" }, h("span", { class: "hin" }, "Flug nach rechts"), h("span", { class: "zurueck" }, "Flug nach links"))] : [],
      h("div", { class: "zeile gleichmass" }, h("span", {}, "Gleichmäßigkeit"), h("span", { class: "wert" }, word), h("b", { class: tint(p) }, p + " %"), h("i", { class: tint(p), style: `--anteil:${p}%` }))),
    group(null, row("Tempo", number(f.speed) + " km/h", number(f.topSpeed)), row("Flughöhe", number(f.height, 1) + " m", number(f.topHeight, 1)),
      row("Abstand", number(f.distance, 1) + " m"), row("Ein Schlag alle", number(f.beat, 2) + " s"), row("Dauer", clock(r.duration) + " min")),
    h("p", { class: "fuss" }, "Tempo und Abstand sind aus der Größe des Indiacas im Bild geschätzt, die Flughöhe über den Händen aus der Flugzeit. Aufschlag und letzter Ball zählen hier nicht mit."),
  ] }
}

/** Alle Flüge übereinander, je Richtung eine Farbe. Je gleichmäßiger, desto enger liegen sie. */
function flightPaths(arcs) {
  const svg = (tag, props) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [k, v] of Object.entries(props)) e.setAttribute(k, v); return e }
  const xs = arcs.flatMap((a) => a.filter((_, i) => i % 2 === 0)), ys = arcs.flatMap((a) => a.filter((_, i) => i % 2))
  const left = Math.min(...xs), top = Math.min(...ys), box = svg("svg", { class: "bahnen", role: "img", "aria-label": "Flugbahnen", viewBox: `${left} ${top} ${Math.max(1, Math.max(...xs) - left)} ${Math.max(1, Math.max(...ys) - top)}` })
  for (const a of arcs) {
    const p = Array.from({ length: a.length / 2 }, (_, i) => [a[2 * i], a[2 * i + 1]]), last = p.length - 1
    let d = "M" + p[0]
    for (let i = 1; i < last; i++) d += `Q${p[i]} ${i === last - 1 ? p[last] : [(p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2]}`
    box.append(svg("path", { d, class: p[last][0] > p[0][0] ? "hin" : "zurueck" }))
  }
  return box
}

function sessionForm(s, isNew) {
  const save = () => {
    s.name = s.name.trim(); s.players = s.players.map((p) => p.trim()).filter(Boolean)
    model.store.save(s)
    if (isNew) { model.store.activate(s.id); closeSheet() } else goBack()
  }
  return {
    title: isNew ? "Neues Spiel" : "Spiel bearbeiten",
    left: h("button", { onclick: goBack }, "Abbrechen"), right: h("button", { class: "fett", onclick: save }, isNew ? "Anlegen" : "Speichern"),
    body: [
      group("Name", h("input", { class: "zeile", value: s.name, placeholder: dayTitle(s), "aria-label": "Name", oninput: (e) => { s.name = e.target.value } })),
      group("Spieler", s.players.map((p, i) => h("div", { class: "zeile" },
        h("input", { value: p, placeholder: "Spieler " + (i + 1), "aria-label": "Spieler " + (i + 1), autocomplete: "off", oninput: (e) => { s.players[i] = e.target.value } }),
        h("button", { class: "blass", "aria-label": "Spieler entfernen", onclick: () => { s.players.splice(i, 1); showPage() } }, icon("s-x")))),
        h("button", { class: "zeile blau", onclick: () => { s.players.push(""); showPage(); [...sheet.querySelectorAll("input")].at(-1).focus() } }, "Spieler hinzufügen")),
      canShare ? [group(null, h("label", { class: "zeile" }, h("span", { class: "titel" }, "Öffentlich teilen"),
        h("input", { type: "checkbox", class: "schalter", role: "switch", checked: !!s.share, onchange: (e) => { s.share = e.target.checked } }))),
        h("p", { class: "fuss" }, "Ist das an, kann jeder im Internet die Spielernamen, den Namen des Spiels und alle Ballwechsel sehen. Nehmt am besten Spitznamen und fragt eure Mitspieler. Videos werden nie geteilt. Ausschalten löscht das Spiel wieder aus der Übersicht.")] : [],
    ].flat(),
  }
}

// MARK: Rekorde von allen

let shared = null                            // geteilte Sessions, null = noch nicht geladen
let sharedError = null
async function openRecords() {
  shared = sharedError = null; openSheet(recordList)
  try { await sync(model.store); shared = await loadShared() } catch (error) { console.warn(error); sharedError = "Die Rekorde konnten nicht geladen werden. Bist du mit dem Internet verbunden?" }
  if (sheet.open && pages[0] === recordList) showPage()
}
const date = (d) => new Date(d).toLocaleDateString("de-DE", { dateStyle: "medium" })
const list = (names) => new Intl.ListFormat("de", { type: "conjunction" }).format(names)
const trophy = (n) => h("span", { class: "wert", "aria-label": "Rekord " + n }, icon("s-pokal"), n)
const entry = (name, detail, record, action) => h(action ? "button" : "div", { class: "zeile", onclick: action ?? (() => {}) },
  h("span", { class: "titel" }, h("b", {}, name), h("small", {}, detail)), trophy(record), action ? icon("s-weiter") : null)

function recordList() {
  const page = { title: "Rekorde von allen", right: done() }
  if (!shared) return { ...page, body: h("p", { class: "leer", role: "status" }, sharedError ?? "Wird geladen") }
  if (!shared.length) return { ...page, body: h("p", { class: "leer" }, "Noch hat niemand ein Spiel geteilt.") }
  const { players, teams } = records(shared)
  return { ...page, body: [
    players.length ? group("Spieler", players.map((p) => entry(p.name, (p.best.mates.length ? "mit " + list(p.best.mates) + ", " : "") + date(p.best.date), p.best.length, () => push(() => playerView(p))))) : null,
    teams.length ? group("Teams", teams.map((t) => entry(list(t.names), date(t.best.date), t.best.length, () => push(() => sharedView(t.best.session))))) : null,
    group("Letzte Spiele", shared.slice(0, 50).map((s) => entry(title(s), list(s.players), best(s), () => push(() => sharedView(s))))),
  ] }
}

function playerView(p) {
  return { title: p.name, right: done(), body: [
    group(null, fact("Persönlicher Rekord", p.best.length), p.best.mates.length ? fact("Aufgestellt mit", list(p.best.mates)) : [], fact("Am", date(p.best.date)), fact("Ballwechsel insgesamt", p.rallies),
      h("button", { class: "zeile blau", onclick: () => push(() => sharedView(p.best.session)) }, "Spiel ansehen")),
    group("Rekorde mit anderen", p.teams.filter((t) => t.mates.length).map((t) => entry(list(t.mates), date(t.best.date), t.best.length, () => push(() => sharedView(t.best.session))))),
  ] }
}

function sharedView(s) {
  const top = best(s)
  return { title: title(s), right: done(), body: [
    group(null, s.players.length ? fact("Spieler", list(s.players)) : [], fact("Rekord", top), fact("Ballwechsel", s.rallies.length), fact("Durchschnitt", average(s).toLocaleString("de-DE", { maximumFractionDigits: 1 }))),
    group("Ballwechsel", s.rallies.toReversed().map((r) => h("div", { class: "zeile" }, h("b", { class: "schlaege" }, r.length), r.length === top ? icon("s-pokal") : null,
      h("span", { class: "wert" }, `${clock(r.duration)} min`), h("span", { class: "blass" }, time(r.date))))),
  ] }
}

// MARK: Testaufnahmen

function recordingList() {
  return {
    title: "Testaufnahmen", right: done(),
    body: model.recordings.length ? group(null, model.recordings.map((r) => {
      const i = r.info, same = i.manualCount === i.appCount
      return h("button", { class: "zeile", onclick: () => push(() => ratingView(r, false)) },
        h("span", { class: "titel" }, h("b", {}, day(i.date)), h("small", {}, clock(i.duration) + (i.note ? ", " + i.note : ""))),
        h("span", {}, "App " + i.appCount),
        i.manualCount == null ? h("span", { class: "orange" }, "Zahl fehlt") : h("span", { class: same ? "gruen" : "orange" }, `Du ${i.manualCount}`), icon("s-weiter"))
    })) : h("p", { class: "leer" }, "Noch keine Aufnahmen. Schalte den Testmodus ein und drücke auf Start."),
  }
}

/** Nach dem Stopp: von Hand gezählte Zahl eintragen. Auch zum späteren Nachtragen. */
function ratingView(r, isNew) {
  const i = { ...r.info }
  const save = h("button", { class: "fett", disabled: isNew, onclick: async () => {
    i.manualCount = number.value === "" ? null : Number(number.value); i.note = note.value.trim(); r.info = i
    await model.saveRecording(r); goBack()
  } }, "Speichern")
  const number = h("input", { class: "zeile gross", inputMode: "numeric", value: i.manualCount ?? "", placeholder: "Anzahl", "aria-label": "Von Hand gezählt",
    oninput: () => { number.value = number.value.replace(/\D/g, "").slice(0, 4); save.disabled = isNew && !number.value } })
  const note = h("textarea", { class: "zeile", rows: 2, value: i.note, placeholder: "Notiz, zum Beispiel „einmal runtergefallen“", "aria-label": "Notiz" })
  const ending = i.type.includes("mp4") ? "mp4" : i.type.includes("webm") ? "webm" : "mov"
  const video = isNew ? null : h("video", { controls: true, playsInline: true })
  if (video) loadVideo(r.id, i.type).then((b) => { video.src = URL.createObjectURL(b) })
  const files = async () => [
    new File([await loadVideo(r.id, i.type)], `${r.id}.${ending}`, { type: i.type }),
    new File([JSON.stringify(r.info)], `${r.id}.info.json`, { type: "application/json" }),
    new File([JSON.stringify(r.log)], `${r.id}.erkennung.json`, { type: "application/json" })]
  let ready = null
  if (!isNew && r.log) files().then((f) => { ready = f; export_.disabled = false })          // vorher laden: Teilen geht nur direkt beim Tippen
  const export_ = h("button", { class: "zeile blau", disabled: true, onclick: () => share(ready) }, "Video und Daten teilen")
  return {
    title: isNew ? "Ergebnis eintragen" : day(i.date), right: save, left: isNew ? h("button", { onclick: closeSheet }, "Später") : null,
    body: [
      group("Wie viele Ballwechsel hast du gezählt?", number),
      h("p", { class: "fuss" }, "Zähle alles zwischen Start und Stopp zusammen. Jeder Flug zum anderen Spieler zählt 1, auch der Aufschlag und der letzte Ball."),
      group(null, note),
      group(null, fact("App insgesamt", i.appCount), i.camera ? fact("Kamera", CAMERAS[i.camera]) : [], fact("Dauer", clock(i.duration)),
        !isNew && i.modelMs ? fact("Rechenzeit pro Bild", i.modelMs.toLocaleString("de-DE", { maximumFractionDigits: 1 }) + " ms") : [],
        !isNew && i.fps ? fact("Bilder pro Sekunde", Math.round(i.fps)) : [],
        i.interrupted ? h("div", { class: "zeile text" }, "Die Aufnahme wurde unterbrochen, weil die Seite verlassen wurde.") : [],
        !i.completed ? h("div", { class: "zeile text" }, "Die Seite wurde während dieser Aufnahme beendet. Das Video kann unvollständig sein.") : []),
      video ? group(null, video) : null, !isNew && r.log ? group(null, export_) : null,
      group(null, h("button", { class: "zeile gefahr", onclick: () => confirmDelete("Video und Zahlen dieser Aufnahme löschen?", async () => { await model.deleteRecording(r); goBack() }) }, "Aufnahme löschen")),
    ],
  }
}

// MARK: Start

const isInstalled = () => matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches || navigator.standalone === true

let wake = null
async function keepAwake() { try { wake = await navigator.wakeLock?.request("screen") } catch { wake = null } }
document.addEventListener("visibilitychange", () => {
  if (document.hidden) model.stop(true); else { keepAwake(); model.resume() }
})

if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("./sw.js")
navigator.storage?.persist?.()
model.store.onChange = () => sync(model.store)
addEventListener("online", () => sync(model.store)); sync(model.store)
keepAwake(); render()
const query = new URLSearchParams(location.search)          // zum Testen: ?auswerten=/pfad/film.mp4 (nur vom selben Server)
if (query.has("auswerten")) {
  await model.load()
  const url = new URL(query.get("auswerten"), location.href)
  if (url.origin === location.origin) model.analyse(new File([await (await fetch(url)).blob()], "test.mp4", { type: "video/mp4" }))
} else {
  model.load()
  if (!query.has("ohneKamera")) model.startCamera()
}
