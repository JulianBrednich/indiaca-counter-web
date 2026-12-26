// Klick bei jedem Schlag und Ansage alle 50. Eigene Ansagen: Dateien `50.m4a`, `100.m4a` … in web/ansagen/, dann web/bauen.sh.

const STEP = 50
const folder = new URL("../ansagen/", import.meta.url)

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
    for (const name of names) this.#clips[parseInt(name)] = await load(name).catch(() => null)
  }

  hit(count) {
    const c = this.#context
    if (!c) return
    const o = c.createOscillator(), g = c.createGain(), t = c.currentTime
    o.frequency.value = 1900; g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.03)
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.04)
    if (count % STEP === 0) this.#play(this.#clips[count] ?? this.#placeholder)
  }

  #play(clip) {
    if (!clip) return
    const s = this.#context.createBufferSource(); s.buffer = clip; s.connect(this.#context.destination); s.start()
  }
}
