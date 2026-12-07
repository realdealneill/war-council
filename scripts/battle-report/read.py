#!/usr/bin/env python3
"""Read a Dragonfire battle-report screen recording into a structured record.

Same pipeline as the Battle Report Scraper artifact, run locally with your own
Anthropic API key (the artifact can't send images in every view):

  1. ffmpeg samples the video at 10 fps.
  2. Scroll tracking keeps an overlapping frame every half screen of scroll.
  3. Frames are rotated upright and sent to Claude in batches of 6.
  4. The batches are merged into one record (schema 1, same as the artifact).

Usage:
  python3 scripts/battle-report/read.py analysis/videos/<clip>.mov [--every 0.5] [--rotate ccw|cw|none|180] [--model <id>] [--dry-run]

Writes analysis/battles/<clip>.json and <clip>.frames.jpg (the stitched frames,
for re-checking a read). The key is read from ANTHROPIC_API_KEY or from
.env.local (ANTHROPIC_API_KEY=...); it is never printed or written anywhere.
"""
import argparse, base64, io, json, os, re, shutil, subprocess, sys, tempfile, time, urllib.request, urllib.error
from datetime import datetime, timezone
import numpy as np
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
L, C = 200, 60  # samples along the scroll axis x across

PROMPT = """These images are consecutive screenshots of ONE battle report from the mobile game "Game of Thrones: Dragonfire", taken while the player scrolled down. Screens overlap; some lines are cut off at the top or bottom edge.
Transcribe exactly what is visible. Read digits carefully: decimals like 22.965% matter. Skip any line that is cut off at an edge. Never guess or fill in text you can't see.
The report has: a header (battle title such as "Defended Lv. 1 Field", a location with coordinates, a UTC timestamp); a PREPARATIONS section with one panel per side (BLUE panel and RED panel, each headed by a commander or player name in brackets) listing bonus lines of the form "[ Label ] (arrow value%). Description." (the arrow is green-up or red-down; some lines have no value); possibly a TROOP FORMATION section; and ROUND panels showing each side's troop type, "troops / max troops" for blue (left) and red (right), and small dragon markers between them (count the red ones and the blue ones).
Reply with ONLY this JSON (use null where not visible, [] for none):
{"header":{"title":string|null,"location":string|null,"timestampUtc":string|null},
 "commanders":{"blue":string|null,"red":string|null},
 "modifiers":[{"side":"blue"|"red","label":"text inside the brackets, e.g. Hunter: Damage vs RSS Defenders","value":number|null,"unit":"%"|null,"arrow":"up"|"down"|null,"description":"the sentence after the value"}],
 "rounds":[{"round":number,"blue":{"troopType":string|null,"troops":number|null,"max":number|null,"dragonMarkers":number|null},"red":{"troopType":string|null,"troops":number|null,"max":number|null,"dragonMarkers":number|null}}],
 "formation":[{"side":"blue"|"red","text":"any troop-formation line, dragon names, stars, levels"}],
 "other":["any other readable text that fits none of the above"]}
Numbers are plain JSON numbers (31546, not "31,546")."""


def api_key():
    k = os.environ.get("ANTHROPIC_API_KEY")
    if k:
        return k.strip()
    p = os.path.join(ROOT, ".env.local")
    if os.path.exists(p):
        for line in open(p, encoding="utf-8"):
            m = re.match(r"\s*ANTHROPIC_API_KEY\s*=\s*['\"]?([^'\"\s#]+)", line)
            if m:
                return m.group(1)
    sys.exit("No API key: add ANTHROPIC_API_KEY=... to .env.local (it's gitignored) or set it in the environment.")


def api(path, key, body=None):
    req = urllib.request.Request(
        "https://api.anthropic.com" + path,
        data=None if body is None else json.dumps(body).encode(),
        headers={"x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"},
        method="GET" if body is None else "POST",
    )
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            msg = e.read().decode(errors="replace")[:300]
            if e.code in (429, 500, 502, 503, 529) and attempt < 3:
                time.sleep(5 * (attempt + 1)); continue
            sys.exit(f"API error {e.code}: {msg}")


def pick_model(key):
    data = api("/v1/models?limit=100", key).get("data", [])
    for want in ("sonnet", "opus"):
        for m in data:  # newest first
            if want in m["id"]:
                return m["id"]
    sys.exit("No Sonnet or Opus model is available to this key; pass --model.")


def frames(video, tmp):
    subprocess.run(["ffmpeg", "-v", "error", "-i", video, "-vf", "fps=10", os.path.join(tmp, "s_%05d.png")], check=True)
    return sorted(os.path.join(tmp, f) for f in os.listdir(tmp) if f.startswith("s_"))


def grid(path, axis_x):
    im = Image.open(path).convert("L")
    a = np.asarray(im.resize((L, C) if axis_x else (C, L), Image.BILINEAR), dtype=np.float32) / 255
    return a if axis_x else a.T  # [across][along]


def shift(a, b):
    rd = np.abs(a - b).mean(axis=1)
    if rd.max() < 0.01:
        return 0
    mask = rd > np.sort(rd)[int(C * 0.4)]
    if not mask.any():
        return 0
    pa, pb = a[mask].mean(0), b[mask].mean(0)
    best, bs = 1e9, 0
    for s in range(-40, 41):
        e = np.abs(pa[s:] - pb[: L - s]).mean() if s >= 0 else np.abs(pa[: L + s] - pb[-s:]).mean()
        if e < best:
            best, bs = e, s
    return bs


def keep(paths, axis_x, every):
    kept, prev, last, travelled = [], None, None, 0.0
    for i, p in enumerate(paths):
        g = grid(p, axis_x)
        if prev is not None:
            travelled += abs(shift(prev, g))
        new_screen = last is not None and np.abs(last - g).mean() > 0.12 and travelled < every * 0.3
        if last is None or travelled >= every or new_screen:
            kept.append(i); last = g; travelled = 0
        prev = g
    if travelled > every * 0.15 and kept[-1] != len(paths) - 1:
        kept.append(len(paths) - 1)
    return kept


def upright(path, rot):
    im = Image.open(path).convert("RGB")
    im = {"ccw": lambda x: x.rotate(90, expand=True), "cw": lambda x: x.rotate(-90, expand=True), "180": lambda x: x.rotate(180), "none": lambda x: x}[rot](im)
    if im.width < 900:
        im = im.resize((im.width * 2, im.height * 2), Image.LANCZOS)
    return im


def b64(im):
    buf = io.BytesIO(); im.save(buf, "JPEG", quality=92)
    return base64.b64encode(buf.getvalue()).decode()


def parse_json(text):
    t = text.strip()
    m = re.search(r"```(?:json)?\s*(.*?)```", t, re.S)
    if m:
        t = m.group(1)
    a, b = t.find("{"), t.rfind("}")
    return json.loads(t[a : b + 1])


def norm(s):
    return re.sub(r"[^a-z0-9.%]+", " ", str(s or "").lower()).strip()


def merge(rec, part):
    for k in ("title", "location", "timestampUtc"):
        if not rec["header"][k] and (part.get("header") or {}).get(k):
            rec["header"][k] = str(part["header"][k])
    for s in ("blue", "red"):
        if not rec["commanders"][s] and (part.get("commanders") or {}).get(s):
            rec["commanders"][s] = str(part["commanders"][s])
    seen = {f"{m['side']}|{norm(m['label'])}|{m['value']}" for m in rec["modifiers"]}
    for m in part.get("modifiers") or []:
        if not m or m.get("side") not in ("blue", "red") or not m.get("label"):
            continue
        v = m.get("value")
        if v is not None and not isinstance(v, (int, float)):
            try: v = float(re.sub(r"[^0-9.\-]", "", str(v)))
            except ValueError: v = None
        row = {"side": m["side"], "label": str(m["label"]), "value": v, "unit": m.get("unit") or ("%" if v is not None else None),
               "arrow": m.get("arrow") if m.get("arrow") in ("up", "down") else None, "description": str(m.get("description") or "")}
        k = f"{row['side']}|{norm(row['label'])}|{row['value']}"
        if k not in seen:
            seen.add(k); rec["modifiers"].append(row)
    for r in part.get("rounds") or []:
        try: n = int(r.get("round"))
        except (TypeError, ValueError): continue
        cur = next((x for x in rec["rounds"] if x["round"] == n), None)
        if cur is None:
            cur = {"round": n, "blue": {}, "red": {}}; rec["rounds"].append(cur)
        for s in ("blue", "red"):
            for f in ("troopType", "troops", "max", "dragonMarkers"):
                if cur[s].get(f) is None and (r.get(s) or {}).get(f) is not None:
                    cur[s][f] = r[s][f]
    rec["rounds"].sort(key=lambda x: x["round"])
    ft = {f["side"] + norm(f["text"]) for f in rec["formation"]}
    for f in part.get("formation") or []:
        if f and f.get("text") and (f.get("side", "blue") + norm(f["text"])) not in ft:
            ft.add(f.get("side", "blue") + norm(f["text"])); rec["formation"].append({"side": "red" if f.get("side") == "red" else "blue", "text": str(f["text"])})
    ot = {norm(o) for o in rec["other"]}
    for o in part.get("other") or []:
        if o and norm(o) not in ot:
            ot.add(norm(o)); rec["other"].append(str(o))
    return rec


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("--every", type=float, default=0.5, help="keep a frame every N screens of scroll (default 0.5)")
    ap.add_argument("--rotate", choices=["ccw", "cw", "none", "180"], help="default: ccw for portrait recordings")
    ap.add_argument("--model")
    ap.add_argument("--batch", type=int, default=6)
    ap.add_argument("--dry-run", action="store_true", help="pick frames and write the frame sheet, but don't call the API")
    a = ap.parse_args()
    if not shutil.which("ffmpeg"):
        sys.exit("ffmpeg isn't installed.")
    video = os.path.abspath(a.video)
    stem = os.path.splitext(os.path.basename(video))[0]
    out_dir = os.path.join(ROOT, "analysis", "battles"); os.makedirs(out_dir, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        paths = frames(video, tmp)
        w, h = Image.open(paths[0]).size
        rot = a.rotate or ("ccw" if h > w else "none")
        idx = keep(paths, rot in ("ccw", "cw"), a.every * L)
        ups = [upright(paths[i], rot) for i in idx]
        times = [round(i / 10, 1) for i in idx]
        print(f"{len(paths)} samples -> {len(idx)} overlapping frames kept (rotation {rot})")
        sheet = Image.new("RGB", (max(u.width for u in ups) // 2, sum(u.height for u in ups) // 2))
        y = 0
        for u in ups:
            s = u.resize((u.width // 2, u.height // 2)); sheet.paste(s, (0, y)); y += s.height
        sheet_path = os.path.join(out_dir, f"{stem}.frames.jpg"); sheet.save(sheet_path, "JPEG", quality=85)
        print(f"frame sheet: {os.path.relpath(sheet_path, ROOT)}")
        if a.dry_run:
            return
        key = api_key()
        model = a.model or pick_model(key)
        per = max(2, a.batch)
        chunks, i = [], 0
        while i < len(ups):
            chunks.append(list(range(i, min(i + per, len(ups)))))
            i += per - 1 if i + per < len(ups) else per
        rec = {"header": {"title": None, "location": None, "timestampUtc": None}, "commanders": {"blue": None, "red": None},
               "modifiers": [], "rounds": [], "formation": [], "other": []}
        for c, ch in enumerate(chunks):
            print(f"reading part {c + 1}/{len(chunks)} ({len(ch)} frames) with {model} ...", flush=True)
            content = [{"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": b64(ups[j])}} for j in ch]
            content.append({"type": "text", "text": f"{PROMPT}\n\nThis is part {c + 1} of {len(chunks)} ({len(ch)} screenshots, in scroll order)."})
            r = api("/v1/messages", key, {"model": model, "max_tokens": 8000, "messages": [{"role": "user", "content": content}]})
            text = "".join(b.get("text", "") for b in r.get("content", []) if b.get("type") == "text")
            try:
                merge(rec, parse_json(text))
            except (ValueError, json.JSONDecodeError):
                print(f"  part {c + 1}: reply wasn't valid JSON; skipped (raw saved next to the record)")
                open(os.path.join(out_dir, f"{stem}.part{c + 1}.txt"), "w", encoding="utf-8").write(text)
        rec.update({
            "meta": {"kind": "", "mySide": "blue", "result": "unknown", "myLeft": "", "myVanguard": "", "myRight": "", "enemyLeft": "", "enemyVanguard": "", "enemyRight": "", "notes": ""},
            "source": {"video": os.path.basename(video), "frames": len(ups), "frameTimes": times, "rotation": rot, "model": model,
                       "readAt": datetime.now(timezone.utc).isoformat(timespec="seconds"), "reader": "scripts/battle-report/read.py"},
            "sheetAsset": None, "schema": 1,
        })
        out = os.path.join(out_dir, f"{stem}.json")
        json.dump(rec, open(out, "w", encoding="utf-8"), indent=2, ensure_ascii=False)
        print(f"wrote {os.path.relpath(out, ROOT)}: {len(rec['modifiers'])} Preparations lines, {len(rec['rounds'])} rounds")


if __name__ == "__main__":
    main()
