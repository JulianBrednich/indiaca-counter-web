// Verbindet Bildquelle, Erkennung und Zähler. Entspricht CounterModel.swift.
import { Detector } from "./erkennung.js"
import { CAMERAS, openCamera } from "./kamera.js"
import { FilmRoll, Tape, drawCount, drawOverlay, makeReel } from "./film.js"
import { RunLog } from "./spiel.js"
import { Sound } from "./ton.js"
import { RallyCounter } from "./zaehler.js"
import * as disk from "./speicher.js"

const round = (v) => Math.round(v * 1e4) / 1e4
const ending = (type) => type.includes("mp4") ? ".mp4" : ".webm"

export class CounterModel {
  store = new disk.SessionStore()
  count = 0; isRecord = false; current = null
  lastRally = null                        // gerade beendet, bis der nächste beginnt
  message = null; engine = null           // worauf das Modell rechnet
  isRunning = false; isSaving = false; isVideo = false; isLive = false
  runTime = 0
  result = null                           // nach dem Stopp, nur mit Video: {file, highlights, reel}
  exporting = null                        // Highlights werden gerade geschrieben: Anteil 0…1
  toRate = null                           // gerade beendete Testaufnahme
  recordings = []
  camera = disk.setting("kamera", "front")
  soundOn = disk.setting("ton", true)
  films = disk.setting("filmen", true)    // beim Spielen ein Video mit Kasten, Flugbahn und Zahl schreiben
  testMode = disk.setting("testmodus", false)

  #detector = new Detector(); #sound = new Sound()
  #video; #view; #changed
  #frame = document.createElement("canvas"); #filmCanvas = document.createElement("canvas")
  #trail = []; #counter = new RallyCounter(); #log = new RunLog()
  #restart = false; #busy = false; #waiting = null; #run = 0; #lastFrame = 0; #runStart = null; #stream = null; #url = null; #file = null
  #films = null; #test = null; #shown = 0; #skipped = 0; #seen = 0

  /** @param changed wird aufgerufen, wenn die Oberfläche neu gezeichnet werden soll */
  constructor(video, view, changed) {
    this.#video = video; this.#view = view; this.#changed = changed
    if (!(this.camera in CAMERAS)) this.camera = "front"
    FilmRoll.clear()
    this.#refresh()
  }

  get isMirrored() { return !this.isVideo && this.camera === "front" }
  get best() { return Math.max(this.store.best, this.isRunning && !this.isVideo ? this.count : 0) }
  get canStart() { return this.isLive && !this.isSaving && !this.message && this.exporting === null }

  async load() {
    try {
      const { ready, ms } = await this.#detector.load()
      this.engine = ready
      if (ms > 100) this.message = "Dieses Gerät rechnet zu langsam, um zuverlässig zu zählen. Auf dem iPhone hilft meist ein Update auf iOS 26 oder neuer."
    } catch (error) { this.message = error.message }
    this.#changed()
  }

  // MARK: Quellen

  async startCamera() {
    const run = this.#prepare(false)
    try {
      const stream = await openCamera(this.camera)
      if (run !== this.#run) { stream.getTracks().forEach((t) => t.stop()); return }
      this.#stream = stream
      stream.getVideoTracks()[0].onended = () => { if (run !== this.#run) return; this.stop(true); this.#fail("Die Kamera wurde unterbrochen. Wähle sie über das Kamera-Symbol neu.") }
      this.#video.srcObject = stream
      await this.#video.play()
      this.#listen(run)
    } catch (error) { if (run === this.#run && error.name !== "AbortError") this.#fail(error.message) }
  }

  /** Wertet ein Video von Anfang bis Ende aus. */
  async analyse(file) {
    const run = this.#prepare(true)
    this.#file = file; this.#url = URL.createObjectURL(file)
    this.#video.srcObject = null; this.#video.src = this.#url
    this.#video.playbackRate = 1; this.#skipped = this.#seen = this.#shown = 0
    this.#video.onended = async () => {
      while (this.#busy) await new Promise((r) => setTimeout(r, 10))
      if (run === this.#run) this.stop()
    }
    try {
      await new Promise((ok, no) => { this.#video.onloadedmetadata = ok; this.#video.onerror = () => no(new Error("Das Video konnte nicht gelesen werden.")) })
      if (run !== this.#run) return
      this.#listen(run)
      await this.start()
      await this.#video.play()
    } catch (error) { if (run === this.#run && error.name !== "AbortError") this.#fail(error.message) }
  }

  #prepare(isVideo) {
    this.#stream?.getTracks().forEach((t) => { t.onended = null; t.stop() }); this.#stream = null
    this.#video.pause(); this.#video.onended = this.#video.onerror = null
    if (this.#url) { URL.revokeObjectURL(this.#url); this.#url = null; this.#file = null }
    this.#lastFrame = 0; this.isLive = false; this.isRunning = false
    this.isVideo = isVideo; this.message = null; this.result = null
    this.#reset(); this.#changed()
    return ++this.#run
  }

  /** Nach einer Pause im Hintergrund weiterlaufen. */
  async resume() {
    if (this.isVideo || this.isSaving) return
    const track = this.#stream?.getVideoTracks()[0]
    if (!track || track.readyState === "ended") await this.startCamera()
    else await this.#video.play().catch(() => {})
  }

  #fail(text) { this.message = text; this.#changed() }
  #reset() { this.count = 0; this.isRecord = false; this.lastRally = null; this.#trail = []; this.current = null }

  // MARK: Bilder

  #listen(run) {
    const v = this.#video
    const next = (now, info) => {
      if (run !== this.#run) return
      v.requestVideoFrameCallback(next)
      if (this.isVideo) this.#pace(info.presentedFrames)
      if (!this.engine || !v.videoWidth) return
      const t = this.isVideo ? info.mediaTime : (info.captureTime ?? now) / 1000
      if (this.#busy) this.#waiting = t                 // kommt gleich nach dem laufenden Bild dran
      else if (t > this.#lastFrame) this.#process(t, run)
    }
    v.requestVideoFrameCallback(next)
  }

  /** Videodateien langsamer abspielen, wenn das Gerät nicht jedes Bild schafft. Wird gefilmt, erst wenn sehr viele fehlen: sonst liefe der Film in Zeitlupe. */
  #pace(presented) {
    this.#seen++
    if (this.#shown && presented > this.#shown + 1) this.#skipped += presented - this.#shown - 1
    if (this.#busy) this.#skipped++
    this.#shown = presented
    if (this.#seen < 20) return
    const lost = this.#skipped / this.#seen, v = this.#video
    if (lost > (this.#films ? 0.6 : 0.05)) v.playbackRate = Math.max(0.1, v.playbackRate * (lost > 0.4 ? 0.6 : 0.85))
    else if (lost === 0) v.playbackRate = Math.min(1, v.playbackRate * 1.05)
    this.#seen = this.#skipped = 0
  }

  async #process(t, run) {
    this.#busy = true; this.#waiting = null
    const v = this.#video, w = v.videoWidth, h = v.videoHeight, f = this.#frame
    try {
      if (f.width !== w || f.height !== h) { f.width = w; f.height = h }
      f.getContext("2d", { alpha: false }).drawImage(v, 0, 0, w, h)
      this.#films?.mark(t)                                 // Zeitpunkt des Bilds, nicht des Ergebnisses
      const { detections, ms } = await this.#detector.detect(f, w, h)
      if (run === this.#run) this.#show(t, detections, ms, w, h)
    } catch (error) { this.#fail(error.message) }
    finally { this.#busy = false }
    if (this.#waiting > this.#lastFrame && run === this.#run) this.#process(this.#waiting, run)       // nicht auf das nächste Kamerabild warten
  }

  #show(t, detections, ms, w, h) {
    // Zählen beginnt beim ersten Bild nach dem Start, mit Aufnahme beim ersten Bild, das auch im Video ist
    if (this.#restart && (!this.#test || this.#test.tape === null || this.#test.tape.isRunning)) {
      this.#restart = false; this.#counter = new RallyCounter(!this.isVideo && this.camera === "wide"); this.#log = new RunLog()
      if (this.#test) this.#test.start = this.#test.tape ? t - this.#test.tape.position(t) : 0
    }
    const counts = this.isRunning && !this.#restart, before = this.#counter.count
    const d = this.#counter.update(t, detections, h / w)
    const hit = counts && this.#counter.count > before
    const rally = counts ? this.#log.update(t, d, detections, h / w, hit) : null
    if (counts) this.#films?.update(t, d, this.#log)
    if (counts && this.#test) {
      const log = this.#test.log
      log.times.push(round(t - this.#test.start)); log.ms.push(Math.round(ms * 100) / 100)
      log.dets.push(detections.map((d) => [d.x, d.y, d.w, d.h, d.c].map(round)))
    }

    this.current = d
    if (d) this.#trail.push({ x: d.x, y: d.y }); else this.#trail.shift()
    if (this.#trail.length > 25) this.#trail.shift()
    this.#lastFrame = t; this.isLive = true
    this.#draw(w, h, d)

    if (counts) {
      this.#runStart ??= t; this.runTime = t - this.#runStart
      const record = this.store.best
      if (rally) this.#finished(rally)
      if (hit) {
        this.count = this.#log.rally
        if (this.count === 1) { this.isRecord = false; this.lastRally = null }
        const broken = !this.isVideo && !this.isRecord && record > 0 && this.count > record      // nur beim ersten Schlag über dem Rekord
        if (broken) this.isRecord = true
        navigator.vibrate?.(20)
        if (this.soundOn) this.#sound.hit(this.count, broken)
      }
    }
    this.#changed()
  }

  #draw(w, h, d) {
    const view = this.#view, s = Math.min(1, 1280 / w), vw = Math.round(w * s), vh = Math.round(h * s)
    if (view.width !== vw || view.height !== vh) { view.width = vw; view.height = vh }
    const c = view.getContext("2d", { alpha: false })
    c.drawImage(this.#frame, 0, 0, vw, vh); drawOverlay(c, vw, vh, d, this.#trail)
    if (this.isRunning && this.#films) {
      const f = this.#filmCanvas.getContext("2d", { alpha: false })
      f.drawImage(this.#frame, 0, 0); drawOverlay(f, w, h, d, this.#trail); drawCount(f, h, this.#log.isOpen ? this.#log.rally : 0)
    }
  }

  // MARK: Start und Stopp

  toggleRun() { if (this.isRunning) this.stop(); else this.start() }

  async start() {
    if (this.isRunning || this.isSaving || this.exporting !== null || !this.#video.videoWidth) return
    this.#sound.unlock().catch(() => {})
    if ((this.testMode || this.films) && await disk.isFull()) return this.#fail(`Zu wenig Speicher frei. Eine Minute Video braucht etwa ${this.testMode ? 140 : 60} MB. Das Filmen lässt sich mit dem Kamera-Knopf ausschalten.`)
    try {
      this.result = null; this.#films = this.#test = null
      if (this.testMode) await this.#startTest()
      if (this.films) {
        await FilmRoll.clear()
        const f = this.#filmCanvas; f.width = this.#video.videoWidth; f.height = this.#video.videoHeight
        f.getContext("2d", { alpha: false }).drawImage(this.#video, 0, 0)
        this.#films = new FilmRoll(f.captureStream(60))
      }
      this.#reset(); this.#runStart = null; this.runTime = 0
      this.#restart = true; this.isRunning = true
    } catch (error) { this.#films = this.#test = null; this.#fail("Die Aufnahme konnte nicht gestartet werden: " + error.message) }
    this.#changed()
  }

  async stop(interrupted = false) {
    if (!this.isRunning) return
    const fresh = this.#restart
    if (fresh) this.#log = new RunLog()
    const film = this.#films?.finish(this.#log), test = this.#test, last = this.#log.close()
    this.isRunning = false; this.isSaving = true; this.#restart = false; this.#films = this.#test = null
    this.#changed()
    try {
      if (last) this.#finished(last, !interrupted)
      if (test) await this.#finishTest(test, fresh, interrupted)
    } catch (error) { this.message = "Die Testaufnahme wurde nicht gespeichert: " + error.message }
    try {
      if (film) {
        const { tape, highlights } = film, video = await tape.finish(), name = "Indiaca " + new Date().toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }).replace(",", "").replace(":", "-")
        this.result = {
          file: new File([video], name + ending(tape.type), { type: tape.type }), reel: null,
          highlights: highlights.map(([a, b]) => [tape.position(a), tape.position(b)]),
        }
      }
    } catch (error) { this.message = "Das Video konnte nicht geschrieben werden: " + error.message }
    this.isSaving = false
    this.#changed()
  }

  /** Schreibt die Highlights als eigenes Video. Dauert so lange wie sie selbst. */
  async makeReel() {
    const r = this.result
    if (!r || r.reel || this.exporting !== null) return
    this.exporting = 0; this.#changed()
    try {
      const video = await makeReel(r.file, r.highlights, (part) => { this.exporting = part; this.#changed() })
      r.reel = new File([video], r.file.name.replace("Indiaca", "Indiaca Highlights").replace(/\.\w+$/, ending(video.type)), { type: video.type })
    } catch (error) { this.message = "Die Highlights konnten nicht geschrieben werden: " + error.message }
    this.exporting = null; this.#changed()
  }

  /** Sagt den Endstand an, nach einem Rekord mit „Neuer Rekord“ davor, und trägt ihn ein. Ausgewertete Videos zählen nicht für Session und Rekord. */
  #finished(rally, announce = true) {
    const top = this.store.best, record = !this.isVideo && top > 0 && rally.length > top      // wie die Anzeige: der allererste Ballwechsel ist keiner
    if (this.soundOn && announce) this.#sound.say(rally.length, record)
    this.lastRally = rally
    if (!this.isVideo) this.store.add(rally)
  }

  // MARK: Testmodus: alles wie sonst, zusätzlich Rohvideo und Erkennungen behalten

  async #startTest() {
    const now = new Date(), two = (n) => String(n).padStart(2, "0")
    const id = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}_${two(now.getHours())}-${two(now.getMinutes())}-${two(now.getSeconds())}`
    const info = { id, date: now.toISOString(), duration: 0, appCount: 0, flights: [], manualCount: null, note: "", completed: false, interrupted: false,
                   lostFrames: 0, modelMs: null, fps: null, camera: this.isVideo ? null : this.camera, device: "Web, " + this.engine, system: navigator.userAgent, type: "" }
    let tape = null
    if (this.isVideo) { info.type = this.#file.type || "video/quicktime"; await disk.putPart(id, 0, this.#file) }     // das Original behalten
    else { tape = new Tape(id, this.#stream, 10e6); info.type = tape.type }
    await disk.saveRecording({ id, info, log: null })
    tape?.start()
    this.#test = { info, tape, start: 0, log: { times: [], dets: [], ms: [] } }
  }

  async #finishTest({ info, tape, start, log }, fresh, interrupted) {
    if (fresh || !log.times.length) { await tape?.finish().catch(() => {}); await disk.deleteRecording(info.id); throw new Error("Es kam kein Bild an.") }
    info.flights = this.#counter.events.map((t) => round(t - start)); info.appCount = info.flights.length
    info.duration = log.times.at(-1); info.interrupted = interrupted; info.completed = true
    info.modelMs = [...log.ms].sort((a, b) => a - b)[log.ms.length >> 1]
    if (info.duration > 0) info.fps = (log.times.length - 1) / (info.duration - log.times[0])
    const recording = { id: info.id, info, log }
    await disk.saveRecording(recording)                   // zuerst die Zahlen sichern, dann das Video abschließen
    try { await tape?.finish() } finally { await this.#refresh(); this.toRate = recording }
  }

  async #refresh() { this.recordings = await disk.loadRecordings().catch(() => []); this.#changed() }
  async saveRecording(r) { await disk.saveRecording(r).catch((e) => { this.message = "Speichern fehlgeschlagen: " + e.message }); await this.#refresh() }
  async deleteRecording(r) { await disk.deleteRecording(r.id).catch((e) => { this.message = "Löschen fehlgeschlagen: " + e.message }); await this.#refresh() }

  // MARK: Einstellungen

  async use(camera) {
    if (this.isRunning || this.isSaving) return
    this.camera = camera; disk.setSetting("kamera", camera)
    await this.startCamera()
  }
  toggle(name, key) { this[name] = !this[name]; disk.setSetting(key, this[name]); this.#changed() }
  dismissMessage() { this.message = null; this.#changed() }
  closeResult() { this.result = null; this.#changed() }
}
