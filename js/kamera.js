// Kameras des Geräts. Welche es gibt, verrät der Browser erst nach der Erlaubnis.

export const CAMERAS = { front: "Innenkamera", back: "Außenkamera", wide: "Außenkamera 0,5×" }

let known = null

export async function availableCameras() {
  const all = (await navigator.mediaDevices?.enumerateDevices() ?? []).filter((d) => d.kind === "videoinput" && d.label)
  if (all.length) {
    const back = all.filter((d) => /back|rück|rear|environment/i.test(d.label))
    known = { front: true, back: back.length > 0, wide: all.find((d) => /ultra/i.test(d.label))?.deviceId }
  }
  return Object.keys(CAMERAS).filter((c) => known ? known[c] : c === "front")
}

export async function openCamera(camera) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("Hier ist keine Kamera verfügbar. Du kannst stattdessen ein Video auswerten.")
  const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } }      // das Modell sieht 640×384, mehr kostet nur Speicher
  if (camera === "wide" && !known) (await ask({ video: { facingMode: "environment" } })).getTracks().forEach((t) => t.stop())
  if (camera === "wide" && !known) await availableCameras()
  if (camera === "wide" && known?.wide) video.deviceId = { exact: known.wide }
  else video.facingMode = camera === "front" ? "user" : "environment"
  const stream = await ask({ video, audio: false })
  await availableCameras()
  return stream
}

async function ask(constraints) {
  try { return await navigator.mediaDevices.getUserMedia(constraints) } catch (error) {
    throw new Error(error.name === "NotAllowedError" ? "Kein Kamerazugriff. Bitte in den Einstellungen des Browsers erlauben und neu laden."
      : error.name === "NotReadableError" ? "Die Kamera wird gerade von einer anderen App benutzt."
      : "Hier ist keine Kamera verfügbar. Du kannst stattdessen ein Video auswerten.")
  }
}
