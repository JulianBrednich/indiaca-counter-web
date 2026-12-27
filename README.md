# Indiaca Counter

Zählt Indiaca-Ballwechsel automatisch mit der Kamera, direkt im Browser. Bild und Videos verlassen das Gerät nicht. Von Spielen, bei denen „Öffentlich teilen“ an ist, werden Namen und Ballwechsel in einem Online-Speicher veröffentlicht.

## Benutzen

1. Seite öffnen, Kamera erlauben, Handy quer hinstellen, sodass beide Spieler im Bild sind.
2. Auf dem iPhone: Teilen, dann „Zum Home-Bildschirm“. So läuft der Zähler im Vollbild und ohne Internet.
3. ▶ drücken und spielen. Jeder Flug zum anderen Spieler zählt 1. Liegt das Indiaca am Boden oder ist es länger weg, ist der Ballwechsel vorbei und der Endstand wird angesagt.
4. Nach dem Stopp: Highlights oder das ganze Video des letzten Ballwechsels sichern, mit Flugbahn und Zahl im Bild.

## Aufbau

Ohne Framework und ohne Build-Schritt. `js/app.js` ist die Oberfläche, `js/modell.js` der Ablauf, `js/erkennung.js` die Erkennung (YOLO11n, auf der Grafikeinheit mit `js/gpu.js`, sonst mit onnxruntime-web auf dem Prozessor in `js/worker.js`), `js/zaehler.js` und `js/spiel.js` die Zähllogik, `js/flug.js` die Statistik zum Ballwechsel, `js/teilen.js` und `js/rekorde.js` das Teilen und die Rekorde (Firebase, Zugang in `js/online.js`, Regeln in `firestore.rules`).

`bauen.sh` nach jeder Änderung ausführen: Es erneuert die Version für den Offline-Betrieb.

Das Modell wurde mit [Ultralytics YOLO11](https://github.com/ultralytics/ultralytics) trainiert (AGPL-3.0). onnxruntime-web steht unter MIT.
