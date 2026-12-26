// Klick bei jedem Schlag und Ansage alle 50. Eigene Ansagen: `50`, `100` bis `900` und `1000` bis `10000`,
// alles dazwischen wird zusammengesetzt (1150 = 1000 + 100 + 50). Neue Dateien in ios/IndiacaCounter/Ansagen, dann web/bauen.sh.

const STEP = 50
const folder = new URL("../ansagen/", import.meta.url)

/** Die Zahlen, aus denen die Ansage besteht: 1150 → 1000, 100, 50 */
export const partsOf = (count) => [Math.floor(count / 1000) * 1000, Math.floor(count % 1000 / 100) * 100, count % 100].filter((n) => n > 0)

/** Wo der Ton wirklich beginnt und endet. Manche Browser lassen beim Entpacken etwas Stille stehen. */
function bounds(clip) {
  const x = clip.getChannelData(0); let a = 0, b = x.length - 1
  while (a < b && Math.abs(x[a]) < 0.003) a++
  while (b > a && Math.abs(x[b]) < 0.003) b--
  return [a / clip.sampleRate, (b + 1) / clip.sampleRate]
}

export class Sound {
  #context = null; #clips = {}; #placeholder = null

  /** Muss beim Antippen eines Knopfs aufgerufen werden, vorher erlaubt der Browser keinen Ton. */
  async unlock() {
    if (this.#context) { this.#context.resume(); return }
    if (navigator.audioSession) navigator.audioSession.type = "playback"      // auch bei stummgeschaltetem iPhone
    this.#context = new AudioContext(); this.#context.resume()
    const load = async (name) => this.#context.decodeAudioData(await (await fetch(new URL(name, folder))).arrayBuffer())
    this.#placeholder = await load("platzhalter.wav").catch(() => null)
    const names = await (await fetch(new URL("liste.json", folder))).json().catch(() => [])
    await Promise.all(names.map(async (name) => { this.#clips[parseInt(name)] = await load(name).catch(() => null) }))
  }

  hit(count) {
    const c = this.#context
    if (!c) return
    const o = c.createOscillator(), g = c.createGain(), t = c.currentTime
    o.frequency.value = 1900; g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.03)
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.04)
    if (count % STEP === 0) this.#play(this.clipsFor(count))
  }

  /** Eigene Datei für die Zahl, sonst zusammengesetzt, sonst der Platzhalter-Ton. */
  clipsFor(count) {
    if (this.#clips[count]) return [this.#clips[count]]
    const clips = partsOf(count).map((n) => this.#clips[n])
    return clips.every(Boolean) ? clips : [this.#placeholder].filter(Boolean)
  }

  #play(clips) {
    let t = this.#context.currentTime + 0.02
    for (const clip of clips) {
      const [a, b] = bounds(clip), s = this.#context.createBufferSource()
      s.buffer = clip; s.connect(this.#context.destination); s.start(t, a, b - a); t += b - a
    }
  }
}
