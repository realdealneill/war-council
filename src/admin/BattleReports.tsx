import { useAction, useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { AdminNav } from "../components/AdminNav";
import { SEED_DRAGONS } from "../data";
import {
  EMPTY_META,
  batches,
  csv,
  download,
  emptyRecord,
  frameSheet,
  merge,
  norm,
  scanVideo,
  startOf,
  toBase64Jpeg,
  toBlob,
  upright,
  LANES,
  type BattleDragon,
  type BattleMeta,
  type BattleRecord,
  type KeptFrame,
  type Modifier,
  type Rotation,
  type Side,
} from "./battleReportScan";

// Turn a scroll-through video of an in-game battle report into a structured
// record (Preparations bonuses per side, troops per round), tag it with the
// formations involved, and save it to Convex for model analysis. Frames are
// picked in the browser; Claude reads them in convex/battleReports.ts.

const TOKEN_KEY = "dragonfire.battleReaderToken";
type Tab = "formation" | "prep" | "rounds" | "raw";
const LANE_LABEL = { left: "Left flank", vanguard: "Vanguard", right: "Right flank" } as const;
const META_LANE = {
  blue: { left: "myLeft", vanguard: "myVanguard", right: "myRight" },
  red: { left: "enemyLeft", vanguard: "enemyVanguard", right: "enemyRight" },
} as const;

// Fill the six lane tags from the Troop Formation read. `mySide` decides which
// side's dragons are "mine". Only empty fields are filled unless `force`.
function metaFromDragons(meta: BattleMeta, dragons: BattleDragon[], force = false): BattleMeta {
  const out = { ...meta };
  const other: Side = meta.mySide === "blue" ? "red" : "blue";
  for (const d of dragons) {
    const role = d.side === meta.mySide ? "blue" : d.side === other ? "red" : null;
    if (!role) continue;
    const k = META_LANE[role][d.lane];
    if (force || !out[k]) out[k] = d.name;
  }
  return out;
}
const PER_BATCH = 6;
type Source = { video: string | null; frames: number; rotation: string; readAt: string; model?: string };
type SavedRow = NonNullable<ReturnType<typeof useSavedList>>[number];
// list returns null (rather than throwing) when the token is wrong

function useSavedList(token: string) {
  return useQuery(api.battleReports.list, token ? { token } : "skip");
}

const withTimeout = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

const errText = (e: unknown) =>
  e instanceof ConvexError ? String(e.data) : e instanceof Error ? e.message : "Something went wrong.";

const btn =
  "rounded border border-neutral-700 px-3 py-1 text-sm text-neutral-200 hover:bg-neutral-900 disabled:cursor-not-allowed disabled:opacity-40";
const btnPrimary =
  "rounded bg-violet-600 px-3 py-1 text-sm font-medium text-white hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-40";
const input =
  "rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-sm text-neutral-100 focus:border-violet-500 focus:outline-none";

function Panel({ title, step, children, right }: { title: string; step?: number; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="mb-4 rounded-lg border border-neutral-800 bg-neutral-900/40 p-4">
      <div className="mb-3 flex items-center gap-2">
        {step != null && (
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-violet-950/60 text-xs text-violet-200">{step}</span>
        )}
        <h2 className="font-semibold">{title}</h2>
        <div className="ml-auto flex gap-2">{right}</div>
      </div>
      {children}
    </section>
  );
}

function Bar({ value }: { value: number }) {
  return (
    <div className="mt-2 h-1.5 overflow-hidden rounded bg-neutral-800">
      <div className="h-full bg-violet-500 transition-[width]" style={{ width: `${Math.round(value * 100)}%` }} />
    </div>
  );
}

export function BattleReports() {
  const [token, setToken] = useState(() => {
    try {
      return localStorage.getItem(TOKEN_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [tokenDraft, setTokenDraft] = useState(token);
  const saved = useSavedList(token);

  // video + frames
  const vidRef = useRef<HTMLVideoElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [rotation, setRotation] = useState<Rotation>("ccw");
  const [every, setEvery] = useState(0.5);
  const [frames, setFrames] = useState<(KeptFrame & { thumb: string; on: boolean })[]>([]);
  const [scanP, setScanP] = useState<number | null>(null);
  const [videoNote, setVideoNote] = useState("");
  const scanId = useRef(0);

  // reading
  const readFrames = useAction(api.battleReports.readFrames);
  const [readP, setReadP] = useState<number | null>(null);
  const [readNote, setReadNote] = useState<{ text: string; tone?: "ok" | "err" }>({ text: "" });
  const stopRef = useRef(false);

  // record being edited
  const [record, setRecord] = useState<BattleRecord | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [meta, setMeta] = useState<BattleMeta>(EMPTY_META);
  const [currentId, setCurrentId] = useState<Id<"battleReports"> | null>(null);
  const [sheetId, setSheetId] = useState<Id<"_storage"> | undefined>(undefined);
  const [tab, setTab] = useState<Tab>("formation");
  const [saveNote, setSaveNote] = useState<{ text: string; tone?: "ok" | "err" }>({ text: "" });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const save = useMutation(api.battleReports.save);
  const remove = useMutation(api.battleReports.remove);
  const uploadUrl = useMutation(api.battleReports.generateUploadUrl);

  const included = frames.filter((f) => f.on);

  async function runScan(rot = rotation, ev = every) {
    const vid = vidRef.current;
    if (!vid) return;
    const id = ++scanId.current;
    setFrames([]);
    setScanP(0);
    const kept = await scanVideo(vid, rot, ev, setScanP, () => id !== scanId.current);
    if (id !== scanId.current) return;
    setFrames(kept.map((f) => ({ ...f, on: true, thumb: upright(f.canvas, rot, 480).toDataURL("image/jpeg", 0.7) })));
    setScanP(null);
    setVideoNote(`${kept.length} overlapping frames kept from ${vid.duration.toFixed(1)} s. Click a frame to leave it out (splash screens, menus, blurred shots).`);
  }

  async function openVideo(f: File) {
    const vid = vidRef.current;
    if (!vid) return;
    setFile(f);
    setFrames([]);
    setVideoNote(`Opening ${f.name} (${(f.size / 1e6).toFixed(0)} MB)…`);
    if (vid.src) URL.revokeObjectURL(vid.src);
    vid.src = URL.createObjectURL(f);
    vid.load();
    // iOS Safari often never fires loadeddata for a video nobody is playing,
    // so wait only for metadata (size + duration), then force a first frame
    // to decode with a tiny seek. Time out instead of hanging forever.
    try {
      await withTimeout(
        new Promise<void>((res, rej) => {
          if (vid.readyState >= 1) return res();
          vid.onloadedmetadata = () => res();
          vid.onerror = () => rej(new Error("decode"));
        }),
        30000
      );
      await withTimeout(
        new Promise<void>((res) => {
          vid.addEventListener("seeked", () => res(), { once: true });
          vid.currentTime = 0.01;
        }),
        15000
      );
    } catch {
      setVideoNote(
        "This browser couldn't open that video. On iPhone, try Settings → Camera → Formats → Most Compatible, or share the clip as a file and pick it from Files instead of Photos."
      );
      return;
    }
    const rot: Rotation = vid.videoHeight > vid.videoWidth ? "ccw" : "none";
    setRotation(rot);
    await runScan(rot);
  }

  async function read() {
    if (!token) return setReadNote({ text: "Enter the admin token first.", tone: "err" });
    const chunks = batches(included, PER_BATCH);
    stopRef.current = false;
    setReadP(0);
    const rec = emptyRecord();
    const src: Source = { video: file?.name ?? null, frames: included.length, rotation, readAt: new Date().toISOString() };
    setRecord(null);
    setCurrentId(null);
    setSheetId(undefined);
    setMeta(EMPTY_META);
    setConfirmDelete(false);
    setSaveNote({ text: "" });
    let tokIn = 0, tokOut = 0;
    try {
      for (let c = 0; c < chunks.length; c++) {
        if (stopRef.current) {
          setReadNote({ text: "Stopped. Whatever was read so far is kept below." });
          return;
        }
        setReadNote({ text: `Reading part ${c + 1} of ${chunks.length}… (each part takes up to a minute)` });
        setReadP(c / chunks.length);
        const images = chunks[c].map((f) => toBase64Jpeg(upright(f.canvas, rotation, 1568)));
        const out = await readFrames({ token, images, part: c + 1, parts: chunks.length });
        merge(rec, out.result);
        src.model = out.model;
        tokIn += out.inputTokens;
        tokOut += out.outputTokens;
        setRecord(structuredClone(rec));
        setSource({ ...src });
      }
      setReadP(1);
      if (rec.dragons.length) setMeta((m) => metaFromDragons(m, rec.dragons));
      setTab(rec.dragons.length ? "formation" : "prep");
      setReadNote({
        text: `Read ${rec.dragons.length} dragons, ${rec.modifiers.length} Preparations lines and ${rec.rounds.length} rounds (${tokIn.toLocaleString()} in + ${tokOut.toLocaleString()} out tokens). Check them, tag the battle, then save.`,
        tone: "ok",
      });
    } catch (e) {
      setReadNote({ text: `${errText(e)} Whatever was read before this part is kept below.`, tone: "err" });
    } finally {
      setReadP(null);
    }
  }

  async function doSave() {
    if (!record || !source) return;
    setSaveNote({ text: "Saving…" });
    try {
      let sheet = sheetId;
      if (!sheet && included.length) {
        try {
          const url = await uploadUrl({ token });
          const blob = await toBlob(frameSheet(included, rotation), "image/jpeg", 0.85);
          const res = await fetch(url, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob });
          if (res.ok) sheet = ((await res.json()) as { storageId: Id<"_storage"> }).storageId;
        } catch {
          /* the record still saves without its frame sheet */
        }
      }
      const id = await save({ token, id: currentId ?? undefined, report: { ...record, meta, source, sheet, schema: 2 } });
      setCurrentId(id);
      setSheetId(sheet);
      setSaveNote({ text: "Saved.", tone: "ok" });
    } catch (e) {
      setSaveNote({ text: errText(e), tone: "err" });
    }
  }

  async function doDelete() {
    if (!currentId) return;
    try {
      await remove({ token, id: currentId });
      setRecord(null);
      setCurrentId(null);
      setSaveNote({ text: "" });
    } catch (e) {
      setSaveNote({ text: errText(e), tone: "err" });
    }
    setConfirmDelete(false);
  }

  function openSaved(s: SavedRow) {
    setRecord({ header: s.header, commanders: s.commanders, start: s.start, modifiers: s.modifiers, rounds: s.rounds, dragons: s.dragons ?? [], formation: s.formation, other: s.other });
    setTab(s.dragons?.length ? "formation" : "prep");
    setSource(s.source);
    setMeta(s.meta as BattleMeta);
    setCurrentId(s._id);
    setSheetId(s.sheet);
    setConfirmDelete(false);
    setSaveNote({ text: "" });
    document.getElementById("record")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div className="min-h-screen bg-neutral-950 p-6 text-neutral-100">
      <AdminNav current="/admin/battle-reports" />
      <h1 className="mb-1 text-xl font-bold">Battle reports</h1>
      <p className="mb-4 max-w-3xl text-sm text-neutral-500">
        Record your screen while scrolling a battle report from top to bottom, then drop the video here. Frames are picked in
        your browser; Claude reads them on the Convex backend using the deployment's <code>ANTHROPIC_API_KEY</code>.
      </p>

      <details className="mb-4 max-w-3xl rounded border border-neutral-800 bg-neutral-900/40 px-3 py-2 text-sm text-neutral-300" open={!file}>
        <summary className="cursor-pointer font-medium text-neutral-200">How to record a battle report</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>Open the battle report and start a screen recording on <b>Troop Formation</b> (selected in the left sidebar). Hold still for a second so both rows of dragons are clear.</li>
          <li>Tap <b>Preparations</b> in the left sidebar. Troop Formation collapses and you land at the start of Preparations.</li>
          <li>Slowly scroll down to the very bottom, through every round. Don't expand any other sections on the way.</li>
          <li>Stop recording and drop the video below (on iPhone, pick it from Photos or Files).</li>
        </ol>
      </details>

      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <label htmlFor="token" className="text-neutral-400">Admin token</label>
        <input
          id="token"
          type="password"
          autoComplete="off"
          className={`${input} w-72`}
          value={tokenDraft}
          onChange={(e) => setTokenDraft(e.target.value)}
          placeholder="BATTLE_READER_TOKEN"
        />
        <button
          className={btn}
          onClick={() => {
            const t = tokenDraft.trim();
            setToken(t);
            try {
              localStorage.setItem(TOKEN_KEY, t);
            } catch {
              /* remembered for this visit only */
            }
          }}
        >
          Use token
        </button>
        <span className="text-neutral-500">
          {!token ? "Needed to read and save. It's the BATTLE_READER_TOKEN Convex env var." : "Remembered in this browser."}
        </span>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          <Panel step={1} title="Video">
            <label
              className="flex cursor-pointer flex-col items-center justify-center rounded border border-dashed border-neutral-700 px-4 py-6 text-sm text-neutral-400 hover:border-violet-500"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files[0];
                if (f) void openVideo(f);
              }}
            >
              <span className="text-neutral-200">{file ? file.name : "Drop a screen recording here, or click to choose"}</span>
              <span>MP4 or MOV (H.264). Portrait recordings are rotated automatically.</span>
              <input type="file" accept="video/*" className="hidden" onChange={(e) => e.target.files?.[0] && void openVideo(e.target.files[0])} />
            </label>
            <video ref={vidRef} muted playsInline preload="auto" aria-hidden className="pointer-events-none fixed left-0 top-0 h-2 w-2 opacity-0" />
            <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
              <label className="flex items-center gap-2 text-neutral-400">
                Rotate
                <select
                  className={input}
                  value={rotation}
                  onChange={(e) => {
                    const r = e.target.value as Rotation;
                    setRotation(r);
                    if (file) void runScan(r);
                  }}
                >
                  <option value="ccw">90° left (portrait recording)</option>
                  <option value="cw">90° right</option>
                  <option value="none">None</option>
                  <option value="180">180°</option>
                </select>
              </label>
              <label className="flex items-center gap-2 text-neutral-400">
                Keep a frame every
                <select
                  className={input}
                  value={every}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setEvery(v);
                    if (file) void runScan(rotation, v);
                  }}
                >
                  <option value={0.35}>⅓ screen (more frames)</option>
                  <option value={0.5}>½ screen</option>
                  <option value={0.7}>⅔ screen (fewer frames)</option>
                </select>
              </label>
            </div>
            {scanP != null && <Bar value={scanP} />}
            {videoNote && <p className="mt-2 text-sm text-neutral-400">{videoNote}</p>}
          </Panel>

          {frames.length > 0 && (
            <Panel
              step={2}
              title={`Frames (${included.length} of ${frames.length})`}
              right={
                <>
                  <button
                    className={btn}
                    disabled={!included.length}
                    onClick={async () => {
                      const b = await toBlob(frameSheet(included, rotation), "image/jpeg", 0.9);
                      const a = document.createElement("a");
                      a.href = URL.createObjectURL(b);
                      a.download = "battle-frames.jpg";
                      a.click();
                    }}
                  >
                    Frame sheet
                  </button>
                  {readP != null ? (
                    <button className={btn} onClick={() => (stopRef.current = true)}>Stop after this part</button>
                  ) : (
                    <button className={btnPrimary} disabled={!included.length || !token} onClick={() => void read()}>
                      Read with Claude
                    </button>
                  )}
                </>
              }
            >
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {frames.map((f, i) => (
                  <button
                    key={i}
                    title={f.on ? "Included: click to leave out" : "Left out: click to include"}
                    className={`relative overflow-hidden rounded border ${f.on ? "border-violet-700" : "border-neutral-800 opacity-35"}`}
                    onClick={() => setFrames((fs) => fs.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))}
                  >
                    <img src={f.thumb} alt={`Frame at ${f.t.toFixed(1)} s`} className="block w-full" />
                    <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1 text-xs">{f.t.toFixed(1)} s</span>
                  </button>
                ))}
              </div>
              <p className="mt-2 text-sm text-neutral-500">
                Sent in {batches(included, PER_BATCH).length} part{batches(included, PER_BATCH).length === 1 ? "" : "s"} of up to {PER_BATCH} frames.
              </p>
              {readP != null && <Bar value={readP} />}
              {readNote.text && (
                <p className={`mt-2 text-sm ${readNote.tone === "err" ? "text-red-400" : readNote.tone === "ok" ? "text-emerald-400" : "text-neutral-400"}`}>
                  {readNote.text}
                </p>
              )}
            </Panel>
          )}

          {record && (
            <div id="record">
              <Panel step={3} title="Record" right={<span className="text-sm text-neutral-500">{currentId ? "Saved" : "Not saved yet"}</span>}>
                <RecordView record={record} mySide={meta.mySide} tab={tab} setTab={setTab} onApplyRaw={setRecord} source={source} />
              </Panel>
              <Panel step={4} title="Tag and save">
                <MetaForm meta={meta} setMeta={setMeta} dragons={record.dragons} />
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button className={btnPrimary} disabled={!token} onClick={() => void doSave()}>
                    {currentId ? "Save changes" : "Save battle"}
                  </button>
                  {currentId && !confirmDelete && (
                    <button className={btn} onClick={() => setConfirmDelete(true)}>Delete…</button>
                  )}
                  {confirmDelete && (
                    <>
                      <span className="text-sm text-neutral-400">Delete this battle for good?</span>
                      <button className="rounded bg-red-700 px-3 py-1 text-sm text-white hover:bg-red-600" onClick={() => void doDelete()}>
                        Delete
                      </button>
                      <button className={btn} onClick={() => setConfirmDelete(false)}>Keep</button>
                    </>
                  )}
                  {saveNote.text && (
                    <span className={`text-sm ${saveNote.tone === "err" ? "text-red-400" : saveNote.tone === "ok" ? "text-emerald-400" : "text-neutral-400"}`}>
                      {saveNote.text}
                    </span>
                  )}
                </div>
              </Panel>
            </div>
          )}
        </div>

        <SavedList saved={saved} token={token} currentId={currentId} onOpen={openSaved} />
      </div>
    </div>
  );
}

// ---------- record view

function fmtVal(m: Modifier | null) {
  if (!m) return "—";
  if (m.value == null) return "text only";
  return `${m.arrow === "down" ? "▼" : m.arrow === "up" ? "▲" : ""}${m.value}${m.unit ?? ""}`;
}

function RecordView({
  record,
  mySide,
  tab,
  setTab,
  onApplyRaw,
  source,
}: {
  record: BattleRecord;
  mySide: Side;
  tab: Tab;
  setTab: (t: Tab) => void;
  onApplyRaw: (r: BattleRecord) => void;
  source: Source | null;
}) {
  const h = record.header;
  const count = (s: Side) => record.modifiers.filter((m) => m.side === s).length;
  return (
    <div>
      <div className="mb-3">
        <div className="text-lg font-semibold">{h.title ?? "Untitled battle"}</div>
        <div className="text-sm text-neutral-500">
          {[h.location, h.timestampUtc].filter(Boolean).join(" · ") || "No location or time read"}
          {source?.model && <> · read by {source.model}</>}
        </div>
      </div>
      <div className="mb-3 grid grid-cols-2 gap-2 text-sm">
        {(["blue", "red"] as const).map((s) => (
          <div key={s} className={`rounded border px-3 py-2 ${s === "blue" ? "border-sky-800 bg-sky-950/30" : "border-rose-800 bg-rose-950/30"}`}>
            <b className={s === "blue" ? "text-sky-300" : "text-rose-300"}>{record.commanders[s] ?? (s === "blue" ? "Blue side" : "Red side")}</b>
            <div className="text-neutral-400">
              {count(s)} Preparations lines{mySide === s ? " · you" : ""}
            </div>
          </div>
        ))}
      </div>
      <div className="mb-2 flex gap-1 border-b border-neutral-800 text-sm" role="tablist">
        {(
          [
            ["formation", "Formation"],
            ["prep", "Preparations"],
            ["rounds", "Rounds"],
            ["raw", "Raw JSON"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            className={`-mb-px border-b-2 px-3 py-1.5 ${tab === k ? "border-violet-500 text-violet-200" : "border-transparent text-neutral-400 hover:text-neutral-200"}`}
            onClick={() => setTab(k)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "formation" && <FormationView record={record} />}
      {tab === "prep" && <PrepTable record={record} />}
      {tab === "rounds" && <RoundsView record={record} />}
      {tab === "raw" && <RawEditor record={record} onApply={onApplyRaw} />}
    </div>
  );
}

function Stars({ n }: { n: number | null }) {
  if (n == null) return <span className="text-neutral-500">★?</span>;
  const red = Math.max(0, n - 5), yellow = 5 - red;
  return (
    <span title={`★${n}`} className="tracking-tighter">
      <span className="text-rose-400">{"★".repeat(red)}</span>
      <span className="text-amber-300">{"★".repeat(n > 5 ? yellow : n)}</span>
      <span className="ml-1 text-xs text-neutral-400">{n}</span>
    </span>
  );
}

function FormationView({ record }: { record: BattleRecord }) {
  const ds = record.dragons ?? [];
  if (!ds.length)
    return <p className="text-sm text-neutral-500">No Troop Formation read. Start the recording on the Troop Formation screen to capture both sides' dragons.</p>;
  const card = (side: Side, lane: (typeof LANES)[number]) => {
    const d = ds.find((x) => x.side === side && x.lane === lane);
    const tone = side === "blue" ? "border-sky-800 bg-sky-950/30" : "border-rose-800 bg-rose-950/30";
    if (!d) return <div className={`rounded border px-3 py-2 text-sm text-neutral-500 ${tone}`}>Not read</div>;
    return (
      <div className={`rounded border px-3 py-2 text-sm ${tone}`}>
        <div className="flex items-baseline justify-between gap-2">
          <b>{d.name}</b>
          <span className="text-xs text-neutral-400">Lv {d.level ?? "?"}</span>
        </div>
        <Stars n={d.stars} />
        <div className="text-xs text-neutral-400">
          {d.troopType ?? "troop ?"}{" "}
          {d.affinity === "+" ? <span className="text-emerald-400">(+ affinity)</span> : d.affinity === "-" ? <span className="text-red-400">(− affinity)</span> : null}
        </div>
        {d.statBonus && <div className="text-xs text-emerald-400">{d.statBonus}</div>}
      </div>
    );
  };
  return (
    <div className="grid grid-cols-[auto_repeat(3,minmax(0,1fr))] items-stretch gap-2">
      <div />
      {LANES.map((l) => (
        <div key={l} className="text-center text-xs uppercase tracking-wide text-neutral-500">{LANE_LABEL[l]}</div>
      ))}
      {(["blue", "red"] as const).map((s) => (
        <FormationRow key={s} side={s} label={record.commanders[s] ?? (s === "blue" ? "Blue" : "Red")} cells={LANES.map((l) => card(s, l))} />
      ))}
    </div>
  );
}
function FormationRow({ side, label, cells }: { side: Side; label: string; cells: ReactNode[] }) {
  return (
    <>
      <div className={`self-center pr-2 text-xs font-medium ${side === "blue" ? "text-sky-300" : "text-rose-300"}`}>{label}</div>
      {cells.map((c, i) => (
        <div key={i}>{c}</div>
      ))}
    </>
  );
}

function PrepTable({ record }: { record: BattleRecord }) {
  const rows = useMemo(() => {
    const m = new Map<string, { label: string; desc: string; blue: Modifier | null; red: Modifier | null }>();
    for (const x of record.modifiers) {
      const k = norm(x.label);
      if (!m.has(k)) m.set(k, { label: x.label, desc: x.description, blue: null, red: null });
      const r = m.get(k)!;
      if (!r[x.side]) r[x.side] = x;
    }
    return [...m.values()].sort((a, b) => Number(!!b.blue && !!b.red) - Number(!!a.blue && !!a.red));
  }, [record]);
  if (!rows.length) return <p className="text-sm text-neutral-500">No Preparations lines read yet.</p>;
  const both = rows.filter((r) => r.blue && r.red).length;
  return (
    <div>
      <p className="mb-2 text-sm text-neutral-500">
        {both} lines on both sides, {rows.filter((r) => r.blue && !r.red).length} blue only, {rows.filter((r) => r.red && !r.blue).length} red only.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-neutral-800 text-left text-neutral-500">
              <th className="px-2 py-1">Bonus</th>
              <th className="px-2 py-1 text-right">Blue</th>
              <th className="px-2 py-1 text-right">Red</th>
              <th className="px-2 py-1 text-right">Blue − red</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const gap = r.blue?.value != null && r.red?.value != null ? +(r.blue.value - r.red.value).toFixed(3) : null;
              return (
                <tr key={r.label} className="border-b border-neutral-900 align-top">
                  <td className="px-2 py-1">
                    {r.label}
                    <div className="text-xs text-neutral-500">{r.desc}</div>
                  </td>
                  <td className="px-2 py-1 text-right tabular-nums text-sky-300">{fmtVal(r.blue)}</td>
                  <td className="px-2 py-1 text-right tabular-nums text-rose-300">{fmtVal(r.red)}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{gap == null ? "" : `${gap > 0 ? "+" : ""}${gap}`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RoundsView({ record }: { record: BattleRecord }) {
  const rs = record.rounds;
  if (!rs.length) return <p className="text-sm text-neutral-500">No rounds read yet. Make sure the video scrolls down to the round panels.</p>;
  const W = 640, H = 200, Lp = 44, Rp = 12, T = 12, B = 24;
  const n = Math.max(1, ...rs.map((r) => r.round));
  const x = (i: number) => Lp + (i / n) * (W - Lp - Rp);
  const y = (p: number) => T + (1 - p) * (H - T - B);
  const start = { blue: startOf(record, "blue"), red: startOf(record, "red") };
  const line = (s: Side, color: string) => {
    const max = start[s]?.max ?? rs.find((r) => r[s].max)?.[s].max;
    if (!max) return null;
    // Start at the troops the side actually brought (an under-stocked army starts below 100%).
    const p0 = start[s]?.troops != null ? start[s]!.troops! / max : 1;
    const pts: [number, number][] = [[0, p0], ...rs.filter((r) => r[s].troops != null).map((r) => [r.round, r[s].troops! / max] as [number, number])];
    return (
      <g>
        <polyline fill="none" stroke={color} strokeWidth={2.5} points={pts.map(([i, p]) => `${x(i)},${y(p)}`).join(" ")} />
        {pts.map(([i, p]) => (
          <circle key={i} cx={x(i)} cy={y(p)} r={3.5} fill={color} />
        ))}
      </g>
    );
  };
  const fmt = (v: number | null) => (v == null ? "—" : v.toLocaleString());
  const lost = (i: number, s: Side) => {
    const prev = i ? rs[i - 1][s].troops : (start[s]?.troops ?? rs[i][s].max);
    const cur = rs[i][s].troops;
    return prev != null && cur != null ? (prev - cur).toLocaleString() : "";
  };
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="mb-3 w-full max-w-3xl" role="img" aria-label="Troops remaining per round, as a share of max">
        {[0.25, 0.5, 0.75, 1].map((p) => (
          <g key={p}>
            <line x1={Lp} x2={W - Rp} y1={y(p)} y2={y(p)} stroke="#262626" />
            <text x={Lp - 6} y={y(p) + 4} textAnchor="end" fontSize={11} fill="#737373">{p * 100}%</text>
          </g>
        ))}
        {Array.from({ length: n + 1 }, (_, i) => (
          <text key={i} x={x(i)} y={H - 6} textAnchor="middle" fontSize={11} fill="#737373">{i ? `R${i}` : "start"}</text>
        ))}
        {line("blue", "#38bdf8")}
        {line("red", "#fb7185")}
      </svg>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-neutral-800 text-left text-neutral-500">
              <th className="px-2 py-1">Round</th>
              <th className="px-2 py-1">Blue troops</th>
              <th className="px-2 py-1 text-right">Left</th>
              <th className="px-2 py-1 text-right">Lost</th>
              <th className="px-2 py-1">Red troops</th>
              <th className="px-2 py-1 text-right">Left</th>
              <th className="px-2 py-1 text-right">Lost</th>
              <th className="px-2 py-1 text-right">Dragons B / R</th>
            </tr>
          </thead>
          <tbody>
            {(start.blue || start.red) && (
              <tr className="border-b border-neutral-900 tabular-nums text-neutral-400">
                <td className="px-2 py-1">Start</td>
                <td className="px-2 py-1">{start.blue?.troopType ?? ""} <span className="text-xs">{start.blue?.advantage ?? ""}</span></td>
                <td className="whitespace-nowrap px-2 py-1 text-right text-sky-300">{fmt(start.blue?.troops ?? null)} / {fmt(start.blue?.max ?? null)}</td>
                <td className="px-2 py-1" />
                <td className="px-2 py-1">{start.red?.troopType ?? ""} <span className="text-xs">{start.red?.advantage ?? ""}</span></td>
                <td className="whitespace-nowrap px-2 py-1 text-right text-rose-300">{fmt(start.red?.troops ?? null)} / {fmt(start.red?.max ?? null)}</td>
                <td className="px-2 py-1" />
                <td className="px-2 py-1" />
              </tr>
            )}
            {rs.map((r, i) => (
              <tr key={r.round} className="border-b border-neutral-900 tabular-nums">
                <td className="px-2 py-1">{r.round}</td>
                <td className="px-2 py-1">{r.blue.troopType ?? ""}</td>
                <td className="whitespace-nowrap px-2 py-1 text-right text-sky-300">{fmt(r.blue.troops)} / {fmt(r.blue.max)}</td>
                <td className="px-2 py-1 text-right">{lost(i, "blue")}</td>
                <td className="px-2 py-1">{r.red.troopType ?? ""}</td>
                <td className="whitespace-nowrap px-2 py-1 text-right text-rose-300">{fmt(r.red.troops)} / {fmt(r.red.max)}</td>
                <td className="px-2 py-1 text-right">{lost(i, "red")}</td>
                <td className="px-2 py-1 text-right">{r.blue.dragonMarkers ?? "—"} / {r.red.dragonMarkers ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RawEditor({ record, onApply }: { record: BattleRecord; onApply: (r: BattleRecord) => void }) {
  const [text, setText] = useState(() => JSON.stringify(record, null, 2));
  const [note, setNote] = useState<{ text: string; err?: boolean }>({ text: "" });
  useEffect(() => setText(JSON.stringify(record, null, 2)), [record]);
  return (
    <div>
      <textarea
        className={`${input} h-80 w-full font-mono text-xs`}
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="mt-2 flex items-center gap-2">
        <button
          className={btn}
          onClick={() => {
            try {
              onApply(merge(emptyRecord(), JSON.parse(text)));
              setNote({ text: "Applied." });
            } catch (e) {
              setNote({ text: `That isn't valid JSON: ${(e as Error).message}`, err: true });
            }
          }}
        >
          Apply edits
        </button>
        <span className={`text-sm ${note.err ? "text-red-400" : "text-emerald-400"}`}>{note.text}</span>
      </div>
    </div>
  );
}

// ---------- tags

function MetaForm({ meta, setMeta, dragons }: { meta: BattleMeta; setMeta: (m: BattleMeta) => void; dragons: BattleDragon[] }) {
  const set = <K extends keyof BattleMeta>(k: K, v: BattleMeta[K]) => setMeta({ ...meta, [k]: v });
  const dragonField = (k: keyof BattleMeta, label: string) => (
    <label className="flex flex-col gap-1 text-xs text-neutral-400">
      {label}
      <input className={input} list="battle-dragons" value={meta[k]} onChange={(e) => set(k, e.target.value)} />
    </label>
  );
  return (
    <div className="grid gap-3">
      <datalist id="battle-dragons">
        {SEED_DRAGONS.map((d) => (
          <option key={d.name} value={d.name} />
        ))}
      </datalist>
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col gap-1 text-xs text-neutral-400">
          Battle type
          <select className={input} value={meta.kind} onChange={(e) => set("kind", e.target.value)}>
            <option value="pvp">PvP</option>
            <option value="pve">PvE / NPC</option>
            <option value="rally">Rally</option>
            <option value="other">Other</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-neutral-400">
          I was
          <select
            className={input}
            value={meta.mySide}
            onChange={(e) => {
              // switching sides re-assigns the lane tags from the formation read
              const next = { ...meta, mySide: e.target.value as Side };
              setMeta(dragons.length ? metaFromDragons(next, dragons, true) : next);
            }}
          >
            <option value="blue">Blue (left)</option>
            <option value="red">Red (right)</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-neutral-400">
          Result for me
          <select className={input} value={meta.result} onChange={(e) => set("result", e.target.value)}>
            <option value="win">Win</option>
            <option value="loss">Loss</option>
            <option value="draw">Draw</option>
            <option value="unknown">Not sure</option>
          </select>
        </label>
        {dragons.length > 0 && (
          <button className={`${btn} self-end`} onClick={() => setMeta(metaFromDragons(meta, dragons, true))}>
            Fill lanes from formation
          </button>
        )}
      </div>
      <div className="grid grid-cols-3 gap-3">
        {dragonField("myLeft", "My left flank")}
        {dragonField("myVanguard", "My vanguard")}
        {dragonField("myRight", "My right flank")}
        {dragonField("enemyLeft", "Enemy left flank")}
        {dragonField("enemyVanguard", "Enemy vanguard")}
        {dragonField("enemyRight", "Enemy right flank")}
      </div>
      <label className="flex flex-col gap-1 text-xs text-neutral-400">
        Notes (stars, levels, habits, anything the report doesn't show)
        <textarea className={`${input} h-16`} value={meta.notes} onChange={(e) => set("notes", e.target.value)} />
      </label>
    </div>
  );
}

// ---------- saved list + exports

function SavedList({
  saved,
  token,
  currentId,
  onOpen,
}: {
  saved: SavedRow[] | null | undefined;
  token: string;
  currentId: Id<"battleReports"> | null;
  onOpen: (s: SavedRow) => void;
}) {
  const rows = saved ?? [];
  const exportJson = () =>
    download(
      "dragonfire-battles.json",
      JSON.stringify(
        rows.map(({ sheetUrl: _u, _creationTime: _c, ...r }) => r),
        null,
        2
      )
    );
  const exportDragons = () =>
    download(
      "dragonfire-formations.csv",
      csv([
        ["battle", "title", "kind", "my_side", "result", "side", "lane", "dragon", "level", "stars", "troop", "affinity", "stat_bonus", "total_kills", "ending_troops", "command_kills", "troops_recovered", "basic_attack_kills", "basic_attacks"],
        ...rows.flatMap((s) =>
          (s.dragons ?? []).map((d) => [s._id, s.header.title, s.meta.kind, s.meta.mySide, s.meta.result, d.side, d.lane, d.name, d.level, d.stars, d.troopType, d.affinity, d.statBonus, d.stats.totalKills, d.stats.endingTroops, d.stats.commandKills, d.stats.troopsRecovered, d.stats.basicAttackKills, d.stats.basicAttacks])
        ),
      ])
    );
  const exportMods = () =>
    download(
      "dragonfire-preparations.csv",
      csv([
        ["battle", "title", "kind", "my_side", "result", "side", "label", "value", "unit", "arrow", "description"],
        ...rows.flatMap((s) => s.modifiers.map((m) => [s._id, s.header.title, s.meta.kind, s.meta.mySide, s.meta.result, m.side, m.label, m.value, m.unit, m.arrow, m.description])),
      ])
    );
  const exportRounds = () =>
    download(
      "dragonfire-rounds.csv",
      csv([
        ["battle", "title", "kind", "result", "round", "blue_troop", "blue_troops", "blue_max", "blue_dragons", "red_troop", "red_troops", "red_max", "red_dragons"],
        ...rows.flatMap((s) => {
          // round 0 = the troops each side started with
          const b = startOf(s, "blue"), r0 = startOf(s, "red");
          const zero = b || r0 ? [[s._id, s.header.title, s.meta.kind, s.meta.result, 0, b?.troopType, b?.troops, b?.max, null, r0?.troopType, r0?.troops, r0?.max, null]] : [];
          return [
            ...zero,
            ...s.rounds.map((r) => [s._id, s.header.title, s.meta.kind, s.meta.result, r.round, r.blue.troopType, r.blue.troops, r.blue.max, r.blue.dragonMarkers, r.red.troopType, r.red.troops, r.red.max, r.red.dragonMarkers]),
          ];
        }),
      ])
    );
  return (
    <aside className="h-fit rounded-lg border border-neutral-800 bg-neutral-900/40 p-4">
      <h2 className="mb-2 font-semibold">Saved battles</h2>
      <p className="mb-3 text-sm text-neutral-500">
        {!token ? "Enter the admin token to see saved battles." : saved === undefined ? "Loading…" : saved === null ? "That token doesn't match BATTLE_READER_TOKEN on this deployment." : rows.length ? `${rows.length} battle${rows.length === 1 ? "" : "s"}.` : "None yet."}
      </p>
      <ul className="mb-3 flex max-h-[60vh] flex-col gap-1 overflow-y-auto">
        {rows.map((s) => {
          const mine = [s.meta.myLeft, s.meta.myVanguard, s.meta.myRight].filter(Boolean).join(" · ");
          return (
            <li key={s._id} className="flex items-start gap-1">
              <button
                className={`w-full rounded px-2 py-1.5 text-left text-sm hover:bg-neutral-900 ${s._id === currentId ? "bg-violet-950/40" : ""}`}
                onClick={() => onOpen(s)}
              >
                <div className="font-medium">{s.header.title || "Untitled battle"}</div>
                <div className="text-xs text-neutral-500">{[s.meta.kind.toUpperCase(), s.meta.result, s.header.timestampUtc].filter(Boolean).join(" · ")}</div>
                <div className="text-xs text-neutral-500">{mine || `${s.modifiers.length} lines · ${s.rounds.length} rounds`}</div>
              </button>
              {s.sheetUrl && (
                <a href={s.sheetUrl} target="_blank" rel="noreferrer" className="px-1 py-1.5 text-xs text-violet-300 hover:underline">
                  frames
                </a>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button className={btn} disabled={!rows.length} onClick={exportJson}>JSON</button>
        <button className={btn} disabled={!rows.length} onClick={exportDragons}>Formation CSV</button>
        <button className={btn} disabled={!rows.length} onClick={exportMods}>Preparations CSV</button>
        <button className={btn} disabled={!rows.length} onClick={exportRounds}>Rounds CSV</button>
      </div>
    </aside>
  );
}
