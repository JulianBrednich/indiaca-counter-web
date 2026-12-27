#!/bin/bash
# Nach jeder Änderung an web/, am Modell oder an den Ansagen ausführen. Danach hochladen.
set -e; cd "$(dirname "$0")"
if [ "$1" = modell ]; then          # neues yolo/indiaca.pt übernehmen
  T=$(mktemp -d); cp ../yolo/indiaca.pt "$T/m.pt"
  ../yolo/.venv/bin/python -c "import sys; from ultralytics import YOLO; YOLO(sys.argv[1]).export(format='onnx', imgsz=(384, 640), opset=17, simplify=True)" "$T/m.pt"
  # ohne Metadaten: dort steht sonst der Pfad des eigenen Rechners
  ../yolo/.venv/bin/python -c "import sys, onnx; m = onnx.load(sys.argv[1]); del m.metadata_props[:]; m.doc_string = ''; onnx.save(m, 'modell/indiaca.onnx')" "$T/m.onnx"
  ../yolo/.venv/bin/python ../yolo/export_web.py       # dasselbe Modell für js/gpu.js
fi
# dieselben Ansagen wie in der App
find ansagen -type f ! -name liste.json -delete; cp ../ios/IndiacaCounter/Ansagen/* ansagen/
python3 - <<'P'
import hashlib, json, os, re
names = sorted(f for f in os.listdir("ansagen") if re.fullmatch(r"(\d+(und)?|rekord|tick)\.(m4a|mp3|wav|caf)", f))
json.dump(names, open("ansagen/liste.json", "w"))
files = sorted(os.path.relpath(os.path.join(d, f), ".") for d, _, fs in os.walk(".") if not d.startswith("./.") for f in fs if not f.startswith(".") and f not in ("sw.js", "bauen.sh", "firestore.rules"))
later = [f for f in files if f.startswith("ort/") or f.endswith(".onnx")]       # nur ohne Grafikeinheit nötig, lädt sw.js bei Bedarf
h = hashlib.sha256()
for f in files: h.update(f.encode()); h.update(open(f, "rb").read())
s = open("sw.js").read()
s = re.sub(r"const VERSION = .*\n", lambda m: f'const VERSION = "indiaca-{h.hexdigest()[:10]}", FILES = {json.dumps(["./"] + [f for f in files if f not in later])}\n', s, count=1)
open("sw.js", "w").write(s); print(len(files), "Dateien, Version", h.hexdigest()[:10])
P
