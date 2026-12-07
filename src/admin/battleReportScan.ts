// Browser-side half of /admin/battle-reports: turn a scroll-through video of
// a battle report into a handful of overlapping, upright frames, and merge
// Claude's per-batch transcriptions into one record. The reading itself runs
// in convex/battleReports.ts:readFrames so the API key stays server-side.

export type Rotation = "none" | "ccw" | "cw" | "180";
export type Side = "blue" | "red";

export interface RoundSide {
  troopType: string | null;
  troops: number | null;
  max: number | null;
  dragonMarkers: number | null;
}
export interface Modifier {
  side: Side;
  label: string;
  value: number | null;
  unit: string | null;
  arrow: "up" | "down" | null;
  description: string;
}
export interface BattleRecord {
  header: { title: string | null; location: string | null; timestampUtc: string | null };
  commanders: { blue: string | null; red: string | null };
  modifiers: Modifier[];
  rounds: { round: number; blue: RoundSide; red: RoundSide }[];
  formation: { side: Side; text: string }[];
  other: string[];
}
export interface BattleMeta {
  kind: string;
  mySide: Side;
  result: string;
  myLeft: string;
  myVanguard: string;
  myRight: string;
  enemyLeft: string;
  enemyVanguard: string;
  enemyRight: string;
  notes: string;
}
export const EMPTY_META: BattleMeta = {
  kind: "pvp",
  mySide: "blue",
  result: "unknown",
  myLeft: "",
  myVanguard: "",
  myRight: "",
  enemyLeft: "",
  enemyVanguard: "",
  enemyRight: "",
  notes: "",
};

export interface KeptFrame {
  t: number;
  canvas: HTMLCanvasElement; // the full frame as recorded (not rotated)
}

// ---------- frame selection by scroll tracking
// Each sample is shrunk to L points along the scroll axis × C across. We find
// how far the moving rows shifted since the last sample and keep a frame each
// time the content has travelled `every` screens, so consecutive kept frames
// overlap. A sudden full-screen change with little travel (a cut to another
// screen) is kept too.
const L = 200, C = 60;
type Grid = Float32Array[];

function grayGrid(ctx: CanvasRenderingContext2D, vid: HTMLVideoElement, axisX: boolean): Grid {
  const w = axisX ? L : C, h = axisX ? C : L;
  ctx.drawImage(vid, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const g: Grid = [];
  for (let a = 0; a < C; a++) {
    const row = new Float32Array(L);
    for (let k = 0; k < L; k++) {
      const i = axisX ? (a * w + k) * 4 : (k * w + a) * 4;
      row[k] = (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255;
    }
    g.push(row);
  }
  return g;
}

function meanDiff(a: Grid, b: Grid) {
  let s = 0;
  for (let r = 0; r < C; r++) for (let k = 0; k < L; k++) s += Math.abs(a[r][k] - b[r][k]);
  return s / (C * L);
}

function shiftBetween(a: Grid, b: Grid) {
  const rd = a.map((row, r) => {
    let s = 0;
    for (let k = 0; k < L; k++) s += Math.abs(row[k] - b[r][k]);
    return s / L;
  });
  if (Math.max(...rd) < 0.01) return 0;
  // only the rows that changed (the scrolling list, not the fixed chrome)
  const cut = [...rd].sort((x, y) => x - y)[Math.floor(C * 0.4)];
  const pa = new Float32Array(L), pb = new Float32Array(L);
  let n = 0;
  rd.forEach((v, r) => {
    if (v > cut) {
      n++;
      for (let k = 0; k < L; k++) {
        pa[k] += a[r][k];
        pb[k] += b[r][k];
      }
    }
  });
  if (!n) return 0;
  let best = Infinity, bs = 0;
  for (let s = -40; s <= 40; s++) {
    let e = 0, m = 0;
    for (let k = Math.max(0, -s); k < Math.min(L, L - s); k++) {
      e += Math.abs(pa[k + s] - pb[k]);
      m++;
    }
    e /= m;
    if (e < best) {
      best = e;
      bs = s;
    }
  }
  return bs;
}

function seek(vid: HTMLVideoElement, t: number) {
  return new Promise<void>((res, rej) => {
    const done = () => {
      vid.removeEventListener("seeked", done);
      res();
    };
    vid.addEventListener("seeked", done);
    vid.onerror = () => rej(new Error("decode"));
    vid.currentTime = Math.min(t, Math.max(0, vid.duration - 0.05));
  });
}

function grabFull(vid: HTMLVideoElement) {
  const c = document.createElement("canvas");
  c.width = vid.videoWidth;
  c.height = vid.videoHeight;
  c.getContext("2d")!.drawImage(vid, 0, 0);
  return c;
}

export async function scanVideo(
  vid: HTMLVideoElement,
  rotation: Rotation,
  every: number, // fraction of a screen between kept frames
  onProgress: (p: number) => void,
  isCancelled: () => boolean
): Promise<KeptFrame[]> {
  const dur = vid.duration;
  if (!isFinite(dur) || !dur) return [];
  const axisX = rotation === "ccw" || rotation === "cw";
  const tc = document.createElement("canvas");
  tc.width = axisX ? L : C;
  tc.height = axisX ? C : L;
  const tctx = tc.getContext("2d", { willReadFrequently: true })!;
  const travel = every * L;
  const kept: KeptFrame[] = [];
  let prev: Grid | null = null, lastKept: Grid | null = null, travelled = 0;
  for (let t = 0; t <= dur; t += 0.1) {
    if (isCancelled()) return kept;
    await seek(vid, t);
    const g = grayGrid(tctx, vid, axisX);
    if (prev) travelled += Math.abs(shiftBetween(prev, g));
    const newScreen = lastKept && meanDiff(lastKept, g) > 0.12 && travelled < travel * 0.3;
    if (!lastKept || travelled >= travel || newScreen) {
      kept.push({ t, canvas: grabFull(vid) });
      lastKept = g;
      travelled = 0;
    }
    prev = g;
    onProgress(Math.min(1, t / dur));
  }
  if (travelled > travel * 0.15) {
    await seek(vid, dur);
    kept.push({ t: dur, canvas: grabFull(vid) });
  }
  onProgress(1);
  return kept;
}

// Upright copy of a frame. `maxEdge` caps the long side (Claude downsizes
// anything past ~1568 px anyway, so sending more only costs upload time).
export function upright(c: HTMLCanvasElement, rotation: Rotation, maxEdge?: number) {
  const swap = rotation === "ccw" || rotation === "cw";
  const w0 = swap ? c.height : c.width, h0 = swap ? c.width : c.height;
  const scale = maxEdge ? Math.min(1, maxEdge / Math.max(w0, h0)) : 1;
  const o = document.createElement("canvas");
  o.width = Math.round(w0 * scale);
  o.height = Math.round(h0 * scale);
  const x = o.getContext("2d")!;
  x.imageSmoothingQuality = "high";
  x.translate(o.width / 2, o.height / 2);
  x.rotate(rotation === "ccw" ? -Math.PI / 2 : rotation === "cw" ? Math.PI / 2 : rotation === "180" ? Math.PI : 0);
  x.drawImage(c, (-c.width * scale) / 2, (-c.height * scale) / 2, c.width * scale, c.height * scale);
  return o;
}

export function frameSheet(frames: KeptFrame[], rotation: Rotation) {
  const up = frames.map((f) => upright(f.canvas, rotation, 1568));
  const s = document.createElement("canvas");
  s.width = Math.max(...up.map((c) => c.width));
  s.height = up.reduce((a, c) => a + c.height, 0);
  const x = s.getContext("2d")!;
  let y = 0;
  for (const c of up) {
    x.drawImage(c, 0, y);
    y += c.height;
  }
  return s;
}

export const toBlob = (c: HTMLCanvasElement, type = "image/jpeg", q = 0.85) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("encode"))), type, q));

export const toBase64Jpeg = (c: HTMLCanvasElement, q = 0.88) => c.toDataURL("image/jpeg", q).split(",")[1];

// Batches of `per`, each overlapping the next by one frame so nothing that
// straddles a batch edge is lost.
export function batches<T>(items: T[], per: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; ) {
    out.push(items.slice(i, i + per));
    if (i + per >= items.length) break;
    i += Math.max(1, per - 1);
  }
  return out;
}

// ---------- merging per-batch transcriptions
export const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9.%]+/g, " ").trim();

export function emptyRecord(): BattleRecord {
  return {
    header: { title: null, location: null, timestampUtc: null },
    commanders: { blue: null, red: null },
    modifiers: [],
    rounds: [],
    formation: [],
    other: [],
  };
}

const emptySide = (): RoundSide => ({ troopType: null, troops: null, max: null, dragonMarkers: null });
const num = (x: unknown): number | null => {
  if (typeof x === "number") return Number.isFinite(x) ? x : null;
  if (x == null) return null;
  const v = parseFloat(String(x).replace(/[^0-9.-]/g, ""));
  return Number.isFinite(v) ? v : null;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
// Folds one batch's answer into `rec`: first value wins for single fields,
// lists are de-duplicated (overlapping frames repeat lines).
export function merge(rec: BattleRecord, part: any): BattleRecord {
  if (!part || typeof part !== "object") return rec;
  for (const k of ["title", "location", "timestampUtc"] as const)
    if (!rec.header[k] && part.header?.[k]) rec.header[k] = String(part.header[k]);
  for (const s of ["blue", "red"] as const)
    if (!rec.commanders[s] && part.commanders?.[s]) rec.commanders[s] = String(part.commanders[s]);

  const seen = new Set(rec.modifiers.map((m) => `${m.side}|${norm(m.label)}|${m.value}`));
  for (const m of part.modifiers ?? []) {
    if (!m || (m.side !== "blue" && m.side !== "red") || !m.label) continue;
    const value = num(m.value);
    const row: Modifier = {
      side: m.side,
      label: String(m.label),
      value,
      unit: m.unit != null ? String(m.unit) : value != null ? "%" : null,
      arrow: m.arrow === "up" || m.arrow === "down" ? m.arrow : null,
      description: String(m.description ?? ""),
    };
    const k = `${row.side}|${norm(row.label)}|${row.value}`;
    if (!seen.has(k)) {
      seen.add(k);
      rec.modifiers.push(row);
    }
  }

  for (const r of part.rounds ?? []) {
    const n = Number(r?.round);
    if (!Number.isFinite(n)) continue;
    let cur = rec.rounds.find((x) => x.round === n);
    if (!cur) {
      cur = { round: n, blue: emptySide(), red: emptySide() };
      rec.rounds.push(cur);
    }
    for (const s of ["blue", "red"] as const) {
      const src = r[s] ?? {};
      if (cur[s].troopType == null && src.troopType != null) cur[s].troopType = String(src.troopType);
      for (const f of ["troops", "max", "dragonMarkers"] as const) if (cur[s][f] == null) cur[s][f] = num(src[f]);
    }
  }
  rec.rounds.sort((a, b) => a.round - b.round);

  const ft = new Set(rec.formation.map((f) => f.side + norm(f.text)));
  for (const f of part.formation ?? []) {
    if (!f?.text) continue;
    const side: Side = f.side === "red" ? "red" : "blue";
    if (ft.has(side + norm(f.text))) continue;
    ft.add(side + norm(f.text));
    rec.formation.push({ side, text: String(f.text) });
  }
  const ot = new Set(rec.other.map(norm));
  for (const o of part.other ?? []) {
    if (o && !ot.has(norm(o))) {
      ot.add(norm(o));
      rec.other.push(String(o));
    }
  }
  return rec;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

// ---------- exports
export function csv(rows: unknown[][]) {
  return rows
    .map((r) =>
      r
        .map((v) => {
          const s = String(v ?? "");
          return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(",")
    )
    .join("\n");
}

export function download(filename: string, text: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: filename.endsWith(".csv") ? "text/csv" : "application/json" }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
