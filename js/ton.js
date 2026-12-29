// Tick wie von einer Uhr bei jedem Schlag (`tick`), Ansage alle 50 und am Ende eines Ballwechsels. Eigene Ansagen: `1` bis `19`, `1und` („einund“) bis `9und`,
// `20` bis `90`, `100` bis `900`, `1000` bis `10000`. Alles andere wird erst beim Ansagen zusammengesetzt (1134 = 1000 + 100 + 4und + 30).
// `rekord` („Neuer Rekord“) kommt, sobald der Rekord überschritten ist, und nach dem Ballwechsel noch einmal vor dem Endstand. Neue Dateien in ios/IndiacaCounter/Ansagen, dann web/bauen.sh.

const STEP = 50, PAUSE = 0.25                 // Sekunden zwischen „Neuer Rekord“ und der Zahl
const folder = new URL("../ansagen/", import.meta.url)

/** Die Aufnahmen, aus denen die Ansage besteht: 1134 → 1000, 100, 4und, 30 */
export function partsOf(count) {
  const rest = count % 100, one = rest % 10
  const big = [Math.floor(count / 1000) * 1000, Math.floor(count % 1000 / 100) * 100, rest < 20 || one === 0 ? rest : 0].filter((n) => n > 0).map(String)
  return rest < 20 || one === 0 ? big : [...big, one + "und", String(rest - one)]
}

/** Wo der Ton wirklich beginnt und endet. Manche Browser lassen beim Entpacken etwas Stille stehen. */
function bounds(clip) {
  const x = clip.getChannelData(0); let a = 0, b = x.length - 1
  while (a < b && Math.abs(x[a]) < 0.003) a++
  while (b > a && Math.abs(x[b]) < 0.003) b--
  return [a / clip.sampleRate, (b + 1) / clip.sampleRate]
}

export class Sound {
  #context = null; #clips = {}; #placeholder = null; #until = 0; #loaded = false; #stale = false

  constructor() { document.addEventListener("visibilitychange", () => { if (document.hidden) this.#stale = true }) }

  /** Muss beim Antippen eines Knopfs aufgerufen werden, vorher erlaubt der Browser keinen Ton. */
  async unlock() {
    // War die Seite im Hintergrund, bleibt die alte Tonausgabe auf dem iPhone manchmal stumm. Eine neue hilft wie ein Neustart.
    if (!this.#context || this.#stale || this.#context.state !== "running") {
      this.#context?.close().catch(() => {})
      if (navigator.audioSession) navigator.audioSession.type = "playback"      // auch bei stummgeschaltetem iPhone
      this.#context = new AudioContext(); this.#until = 0; this.#stale = false
      this.#context.resume().catch(() => {})
    }
    if (this.#loaded) return
    this.#loaded = true
    const decoder = new OfflineAudioContext(1, 1, 48000)      // unabhängig von der Tonausgabe, die inzwischen wechseln kann
    const load = async (name) => decoder.decodeAudioData(await (await fetch(new URL(name, folder))).arrayBuffer())
    this.#placeholder = await load("platzhalter.wav").catch(() => null)
    const names = await fetch(new URL("liste.json", folder)).then((r) => r.json()).catch(() => [])
    await Promise.all(names.map(async (name) => { this.#clips[name.split(".")[0]] = await load(name).catch(() => null) }))
    this.#loaded = names.length > 0 && names.every((name) => this.#clips[name.split(".")[0]])      // sonst beim nächsten Start noch einmal
  }

  /** @param record Mit diesem Schlag ist der Rekord überschritten: „Neuer Rekord“ kommt sofort */
  hit(count, record = false) {
    const c = this.#context
    if (!c) return
    if (c.state !== "running") c.resume().catch(() => {})     // zum Beispiel nach einem Anruf
    if (this.#clips.tick) { const s = c.createBufferSource(); s.buffer = this.#clips.tick; s.connect(c.destination); s.start() }
    if (count % STEP === 0) this.say(count, record)
    else if (record && this.#clips.rekord) this.#play([this.#clips.rekord])
  }

  /** @param record sagt vorher „Neuer Rekord“ */
  say(count, record = false) { if (this.#context) this.#play(this.clipsFor(count), record ? this.#clips.rekord : null) }

  /** Eigene Datei für die Zahl, sonst zusammengesetzt, sonst der Platzhalter-Ton. */
  clipsFor(count) {
    if (this.#clips[count]) return [this.#clips[count]]
    const clips = partsOf(count).map((n) => this.#clips[n])
    return clips.every(Boolean) ? clips : [this.#placeholder].filter(Boolean)
  }

  #play(clips, intro) {
    let t = Math.max(this.#context.currentTime + 0.02, this.#until)        // nicht über die vorige Ansage sprechen
    for (const clip of intro ? [intro, ...clips] : clips) {
      const [a, b] = bounds(clip), s = this.#context.createBufferSource()
      s.buffer = clip; s.connect(this.#context.destination); s.start(t, a, b - a); t += b - a + (clip === intro ? PAUSE : 0)
    }
    this.#until = t + 0.1
  }
}
