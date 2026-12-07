import { useAction, useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import * as React from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useCatalog } from "../hooks/useCatalog";
import { useHabitSkills } from "../hooks/useHabitSkills";
import { useSavedRoster } from "../hooks/useSavedRoster";
import type { Dragon } from "../types";
import { AppNav } from "../ui/AppNav";
import { Icon } from "../ui/Icon";
import { toUiDragon } from "../ui/adapt";
import { cx } from "../ui/format";
import { FramePicker, ReadingView, RecordGuide, TokenCard, TokenIcon, VideoPicker, errorKind, type FrameItem, type ReadState } from "./capture";
import { guessResult, guessSide, inputHash, kindLabel, loadDraft, rememberHandle, storeDraft, useBattleToken, useMedia, type BattleDraft } from "./lib";
import { buildContext, type Overview } from "./overview";
import { OverviewPanel, type OverviewStatus } from "./overviewPanel";
import { BattleHeader, FormationSection, PrepComparison, RawJsonEditor, RoundsSection } from "./review";
import { ExportMenu, SavedList, type SavedRow } from "./saved";
import { ShareButton } from "./share";
import { EMPTY_META, batches, emptyRecord, frameSheet, merge, scanVideo, toBase64Jpeg, toBlob, upright, type BattleMeta, type BattleRecord, type Rotation } from "./scan";
import { lanesFromDragons, TagForm, type Guess } from "./tags";
import { ActionBar, BigButton, Card, Lbl, Notice } from "./ui";

// /battles: turn a screen recording of an in-game battle report into a
// structured record, review it, tag and save it, and have Claude explain it.
// Mobile-first (built from the "Battle Reports" design canvas); on wide
// screens the saved list sits alongside and the overview beside the review.

type View = "home" | "frames" | "reading" | "battle" | "save" | "overview" | "saved";
type Source = { video: string | null; frames: number; rotation: string; readAt: string; model?: string };
const PER_BATCH = 6;

const errText = (e: unknown) => (e instanceof ConvexError ? String(e.data) : e instanceof Error ? e.message : "Something went wrong.");

/** Keep the screen awake during long reads, where the browser supports it. */
async function wakeLock(): Promise<() => void> {
  try {
    const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
    const l = await nav.wakeLock?.request("screen");
    return () => void l?.release().catch(() => {});
  } catch {
    return () => {};
  }
}

export function BattlesPage() {
  const wide = useMedia("(min-width: 1024px)");
  const { token, setToken } = useBattleToken();
  const savedQ = useQuery(api.battleReports.list, token ? { token } : "skip");
  const saved = (savedQ ?? []) as SavedRow[];
  const tokenRejected = !!token && savedQ === null;
  const { catalog } = useCatalog();
  const { skills } = useHabitSkills();
  const { removed, overrides } = useSavedRoster();

  // ---- navigation: each view is a history entry so the phone's back gesture works
  const [view, setViewState] = React.useState<View>("home");
  const go = React.useCallback((v: View, replace = false) => {
    setViewState(v);
    if (replace) history.replaceState({ bv: v }, "");
    else history.pushState({ bv: v }, "");
    window.scrollTo({ top: 0 });
  }, []);
  React.useEffect(() => {
    history.replaceState({ bv: "home" }, "");
    const on = (e: PopStateEvent) => setViewState((e.state?.bv as View) ?? "home");
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);

  // ---- video + frames
  const vidRef = React.useRef<HTMLVideoElement>(null);
  const fileInput = React.useRef<HTMLInputElement>(null);
  const [file, setFile] = React.useState<File | null>(null);
  const [rotation, setRotation] = React.useState<Rotation>("ccw");
  const [every, setEvery] = React.useState(0.5);
  const [frames, setFrames] = React.useState<FrameItem[]>([]);
  const [scanP, setScanP] = React.useState<number | null>(null);
  const [scanMs, setScanMs] = React.useState<number | null>(null);
  const [videoErr, setVideoErr] = React.useState<string | null>(null);
  const scanId = React.useRef(0);
  const included = frames.filter((f) => f.on);
  const parts = batches(included, PER_BATCH).length;

  async function runScan(rot = rotation, ev = every) {
    const vid = vidRef.current;
    if (!vid) return;
    const id = ++scanId.current;
    const t0 = Date.now();
    setFrames([]);
    setScanP(0);
    const kept = await scanVideo(vid, rot, ev, setScanP, () => id !== scanId.current);
    if (id !== scanId.current) return;
    setFrames(kept.map((f) => ({ ...f, on: true, thumb: upright(f.canvas, rot, 480).toDataURL("image/jpeg", 0.7) })));
    setScanP(null);
    setScanMs(Date.now() - t0);
  }

  async function openVideo(f: File) {
    const vid = vidRef.current;
    if (!vid) return;
    setFile(f);
    setFrames([]);
    setVideoErr(null);
    setScanP(0);
    if (view !== "frames") go("frames");
    if (vid.src) URL.revokeObjectURL(vid.src);
    vid.src = URL.createObjectURL(f);
    vid.load();
    const timeout = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
    // iOS Safari often never fires loadeddata for a video nobody plays: wait for metadata, then force a first frame with a tiny seek.
    try {
      await timeout(new Promise<void>((res, rej) => {
        if (vid.readyState >= 1) return res();
        vid.onloadedmetadata = () => res();
        vid.onerror = () => rej(new Error("decode"));
      }), 30000);
      await timeout(new Promise<void>((res) => {
        vid.addEventListener("seeked", () => res(), { once: true });
        vid.currentTime = 0.01;
      }), 15000);
    } catch {
      setScanP(null);
      setVideoErr("It's probably HEVC. Set Settings › Camera › Formats › Most Compatible, or pick the file from Files instead of Photos.");
      return;
    }
    const rot: Rotation = vid.videoHeight > vid.videoWidth ? "ccw" : "none";
    setRotation(rot);
    await runScan(rot);
  }

  // ---- the battle being read / edited
  const [record, setRecord] = React.useState<BattleRecord | null>(null);
  const [source, setSource] = React.useState<Source | null>(null);
  const [meta, setMeta] = React.useState<BattleMeta>(EMPTY_META);
  const [guessed, setGuessed] = React.useState<Set<Guess>>(new Set());
  const [currentId, setCurrentId] = React.useState<Id<"battleReports"> | null>(null);
  const [sheetId, setSheetId] = React.useState<Id<"_storage"> | undefined>(undefined);
  const [sheetUrl, setSheetUrl] = React.useState<string | null>(null);
  const [overview, setOverview] = React.useState<Overview | null>(null);
  const [ovStatus, setOvStatus] = React.useState<OverviewStatus>({ kind: "idle" });
  const [saveNote, setSaveNote] = React.useState<{ text: string; tone: "ok" | "warn" } | null>(null);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [shared, setShared] = React.useState(false);

  // ---- unsaved draft: restored on demand, kept in sync while unsaved
  const [draft, setDraft] = React.useState<BattleDraft | null>(loadDraft);
  const unsaved = !!record && !currentId && (record.modifiers.length > 0 || record.dragons.length > 0 || record.rounds.length > 0);
  React.useEffect(() => {
    if (!unsaved || !record) return;
    const d = { record, meta, source, overview, at: Date.now() };
    storeDraft(d);
    setDraft(d);
  }, [unsaved, record, meta, source, overview]);
  React.useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);
  function resumeDraft(d: BattleDraft) {
    setRecord(d.record);
    setMeta(d.meta);
    setSource(d.source);
    setOverview((d.overview as Overview | null) ?? null);
    setOvStatus({ kind: "idle" });
    setGuessed(new Set());
    setCurrentId(null);
    setSheetId(undefined);
    setSheetUrl(null);
    setShared(false);
    setSaveNote(null);
    go("battle");
  }
  function discardDraft() {
    storeDraft(null);
    setDraft(null);
  }

  // ---- reading
  const readFrames = useAction(api.battleReports.readFrames);
  const [read, setRead] = React.useState<ReadState | null>(null);
  const recRef = React.useRef<BattleRecord>(emptyRecord());
  const stopRef = React.useRef(false);

  /** Fill tags the video answers: side from the remembered commander name, result from "Defeat!"/"Victory", lanes from the formation. */
  function applyGuesses(rec: BattleRecord, base: BattleMeta) {
    const g = new Set<Guess>();
    let m = { ...base };
    const side = guessSide(rec);
    if (side) {
      m.mySide = side;
      g.add("mySide");
    }
    const res = guessResult(rec);
    if (res && m.result === "unknown") {
      m.result = res;
      g.add("result");
    }
    if (rec.dragons.length) {
      m = lanesFromDragons(m, rec.dragons);
      g.add("lanes");
    }
    setMeta(m);
    setGuessed(g);
  }

  async function startRead(fromPart = 0) {
    if (!token) return;
    const chunks = batches(included, PER_BATCH);
    const ranges = chunks.map((c) => {
      const a = included.indexOf(c[0]) + 1, b = included.indexOf(c[c.length - 1]) + 1;
      return a === b ? `${a}` : `${a}–${b}`;
    });
    if (fromPart === 0) {
      recRef.current = emptyRecord();
      setRecord(null);
      setCurrentId(null);
      setSheetId(undefined);
      setSheetUrl(null);
      setShared(false);
      setOverview(null);
      setOvStatus({ kind: "idle" });
      setMeta(EMPTY_META);
      setGuessed(new Set());
      setSaveNote(null);
    }
    stopRef.current = false;
    const src: Source = { video: file?.name ?? null, frames: included.length, rotation, readAt: new Date().toISOString() };
    let st: ReadState = read && fromPart > 0
      ? { ...read, status: "reading", part: fromPart, error: undefined, stopRequested: false }
      : { status: "reading", part: 0, parts: chunks.length, ranges, startedAt: Date.now(), tokensIn: 0, tokensOut: 0, model: null, stopRequested: false };
    setRead(st);
    if (view !== "reading") go("reading");
    const release = await wakeLock();
    try {
      for (let c = fromPart; c < chunks.length; c++) {
        if (stopRef.current) {
          st = { ...st, status: "stopped", part: c };
          setRead(st);
          break;
        }
        st = { ...st, part: c };
        setRead(st);
        const images = chunks[c].map((f) => toBase64Jpeg(upright(f.canvas, rotation, 1568)));
        const out = await readFrames({ token, images, part: c + 1, parts: chunks.length });
        merge(recRef.current, out.result);
        src.model = out.model;
        st = { ...st, model: out.model, tokensIn: st.tokensIn + out.inputTokens, tokensOut: st.tokensOut + out.outputTokens };
        setRead(st);
        setRecord(structuredClone(recRef.current));
        setSource({ ...src });
      }
      if (st.status === "reading") {
        st = { ...st, status: "done", part: chunks.length };
        setRead(st);
      }
      applyGuesses(recRef.current, EMPTY_META);
    } catch (e) {
      const message = errText(e);
      st = { ...st, status: "error", error: { kind: errorKind(message), message } };
      setRead(st);
      if (recRef.current.modifiers.length || recRef.current.dragons.length) applyGuesses(recRef.current, EMPTY_META);
    } finally {
      release();
    }
  }

  // ---- save / delete
  const saveMut = useMutation(api.battleReports.save);
  const removeMut = useMutation(api.battleReports.remove);
  const uploadUrl = useMutation(api.battleReports.generateUploadUrl);

  async function doSave() {
    if (!record) return;
    setSaveNote({ text: "Saving…", tone: "ok" });
    try {
      let sheet = sheetId;
      if (!sheet && included.length && !currentId) {
        try {
          const url = await uploadUrl({ token });
          const blob = await toBlob(frameSheet(included, rotation), "image/jpeg", 0.85);
          const res = await fetch(url, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob });
          if (res.ok) sheet = ((await res.json()) as { storageId: Id<"_storage"> }).storageId;
        } catch {
          /* the record still saves without its frame sheet */
        }
      }
      const src = source ?? { video: null, frames: 0, rotation: "none", readAt: new Date().toISOString() };
      const id = await saveMut({ token, id: currentId ?? undefined, report: { ...record, meta, source: src, sheet, overview: overview ?? undefined, schema: 2 } });
      rememberHandle(record.commanders[meta.mySide]);
      discardDraft();
      setCurrentId(id);
      setSheetId(sheet);
      setSaveNote({ text: "Saved. It now counts toward model tuning.", tone: "ok" });
      return id;
    } catch (e) {
      setSaveNote({ text: `Couldn't save: ${errText(e)} Your tags are still here.`, tone: "warn" });
      return null;
    }
  }

  async function doDelete() {
    if (!currentId) return;
    try {
      await removeMut({ token, id: currentId });
      setRecord(null);
      setCurrentId(null);
      setConfirmDelete(false);
      go("saved", true);
    } catch (e) {
      setSaveNote({ text: errText(e), tone: "warn" });
    }
  }

  function openSaved(s: SavedRow) {
    setRecord({ header: s.header, commanders: s.commanders, start: s.start, modifiers: s.modifiers, rounds: s.rounds, dragons: s.dragons ?? [], formation: s.formation, other: s.other });
    setSource(s.source);
    setMeta(s.meta as BattleMeta);
    setGuessed(new Set());
    setCurrentId(s._id);
    setSheetId(s.sheet);
    setSheetUrl(s.sheetUrl);
    setShared(!!s.shared);
    setOverview((s.overview as Overview | undefined) ?? null);
    setOvStatus({ kind: "idle" });
    setConfirmDelete(false);
    setSaveNote(null);
    setRead(null);
    go(s.overview && !wide ? "overview" : "battle");
  }

  // ---- overview
  const explain = useAction(api.battleReports.explain);
  const byName = React.useMemo(() => new Map(catalog.map((d) => [d.name.toLowerCase(), d])), [catalog]);
  const roster = React.useMemo<Dragon[]>(
    () => catalog.filter((d) => !removed.has(d.id) && overrides[d.id]?.active !== false).map((d) => ({ ...d, starRank: overrides[d.id]?.starRank ?? d.starRank })),
    [catalog, removed, overrides]
  );
  const ctx = React.useMemo(
    () => (record ? buildContext({ record, meta, catalog, skills, overrides, roster }) : null),
    [record, meta, catalog, skills, overrides, roster]
  );
  const hash = record ? inputHash(record, meta) : "";
  const stale = !!overview && overview.inputHash !== hash;
  const canWrite = !token ? "Add your access token first." : !catalog.length ? "Loading the dragon catalog…" : null;

  async function doExplain() {
    if (!record || !ctx || canWrite) return;
    setOvStatus({ kind: "writing", startedAt: Date.now() });
    const release = await wakeLock();
    try {
      const ov = (await explain({ token, id: currentId ?? undefined, record: { ...record, meta }, context: ctx.context, inputHash: hash })) as Overview;
      setOverview(ov);
      setOvStatus({ kind: "idle" });
    } catch (e) {
      setOvStatus({ kind: "error", message: `The overview didn't finish. ${errText(e)}` });
    } finally {
      release();
    }
  }

  const pendingJump = React.useRef<string | null>(null);
  const jump = (href: string) => {
    if (view !== "battle") {
      pendingJump.current = href;
      go("battle");
    } else scrollToAnchor(href);
  };
  React.useEffect(() => {
    if (view === "battle" && pendingJump.current) {
      const h = pendingJump.current;
      pendingJump.current = null;
      setTimeout(() => scrollToAnchor(h), 50);
    }
  }, [view]);
  const openBuilder = (t: { left: string; vanguard: string; right: string }) => {
    const q = new URLSearchParams({ left: t.left, vg: t.vanguard, right: t.right });
    window.location.href = `/?${q.toString()}`;
  };

  const artOf = React.useCallback((name: string) => {
    const d = byName.get(name.toLowerCase());
    return d ? toUiDragon(d) : undefined;
  }, [byName]);
  const terms = React.useMemo(() => {
    if (!record) return [];
    const t = new Set<string>();
    for (const r of record.dragons) {
      const d = byName.get(r.name.toLowerCase());
      if (d) {
        t.add(d.breed);
        t.add(`${d.rarity} dragons`);
      }
      if (r.troopType) t.add(r.troopType);
    }
    for (const s of ["blue", "red"] as const) if (record.start?.[s]?.troopType) t.add(record.start[s].troopType!);
    return [...t];
  }, [record, byName]);

  // ---- views
  const isNew = !currentId;
  const titles: Record<View, [string, string?]> = {
    home: ["Battle reports"],
    frames: ["New battle", "Step 1 of 3 · Frames"],
    reading: ["New battle", "Step 2 of 3 · Reading"],
    battle: [isNew ? "New battle" : "Battle", isNew ? "Step 3 of 3 · Review" : undefined],
    save: ["Tag & save"],
    overview: ["Battle overview"],
    saved: ["Saved battles"],
  };
  const [title, step] = titles[view];

  const overviewPanel = (compact: boolean) => (
    <OverviewPanel
      overview={overview}
      status={ovStatus}
      stale={stale}
      canWrite={canWrite}
      mySide={meta.mySide}
      model={ctx?.model ?? null}
      onWrite={doExplain}
      onJump={jump}
      onOpenBuilder={openBuilder}
      compact={compact}
    />
  );

  let body: React.ReactNode = null;
  if (view === "home") {
    body = (
      <div className="flex flex-col gap-5">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">New battle</div>
          <h1 className="mt-1.5 font-display text-2xl font-semibold leading-[30px] text-ink">Turn a screen recording into a battle report</h1>
          <p className="mt-1.5 text-sm leading-5 text-ink-muted">The game can't export reports, so record one and we'll read it: formation, preparations and every round.</p>
        </div>
        {draft && (
          <Notice
            title={`Unsaved battle: ${draft.record.header.title ?? "untitled"}`}
            action={
              <>
                <button onClick={() => (unsaved ? go("battle") : resumeDraft(draft))} className="h-11 flex-1 cursor-pointer rounded-lg bg-ink px-3 text-sm font-semibold text-on-ink">Resume</button>
                <button
                  onClick={() => {
                    discardDraft();
                    if (unsaved) setRecord(null);
                  }}
                  className="h-11 cursor-pointer rounded-lg border border-line-strong bg-surface-raised px-4 text-sm text-ink"
                >
                  Discard
                </button>
              </>
            }
          >
            Read {new Date(draft.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
            {draft.overview ? " · overview written" : ""}. Tag and save it so it isn't lost.
          </Notice>
        )}
        <RecordGuide defaultOpen={!saved.length} />
        <VideoPicker onFile={openVideo} />
        <TokenCard token={token} onSave={setToken} rejected={tokenRejected} />
        <section aria-label="Recent battles" className="flex flex-col gap-2.5 lg:hidden">
          <div className="flex items-baseline justify-between">
            <Lbl>Recent battles</Lbl>
            {saved.length > 3 && <button onClick={() => go("saved")} className="text-[13px] text-ink underline">All saved</button>}
          </div>
          <SavedList rows={saved.slice(0, 3)} currentId={null} onOpen={openSaved} dense />
        </section>
      </div>
    );
  } else if (view === "frames") {
    body = (
      <FramePicker
        file={file}
        frames={frames}
        scanP={scanP}
        scanMs={scanMs}
        error={videoErr}
        rotation={rotation}
        every={every}
        onRotation={(r) => {
          setRotation(r);
          if (file) void runScan(r);
        }}
        onEvery={(e) => {
          setEvery(e);
          if (file) void runScan(rotation, e);
        }}
        onToggle={(i) => setFrames((fs) => fs.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))}
        onChangeVideo={() => fileInput.current?.click()}
        onRead={() => void startRead(0)}
        parts={parts}
        readDisabledReason={!token ? "Add your access token on the Battles home first." : tokenRejected ? "Your access token was rejected." : null}
      />
    );
  } else if (view === "reading" && read) {
    body = (
      <ReadingView
        read={read}
        record={record}
        onStop={() => {
          stopRef.current = true;
          setRead((r) => (r ? { ...r, stopRequested: true } : r));
        }}
        onRetry={() => void startRead(read.part)}
        onReview={() => go("battle")}
        onEditFrames={() => go("frames")}
        onToken={() => go("home")}
      />
    );
  } else if ((view === "battle" || (view === "overview" && wide)) && record) {
    const sections = (
      <div className="flex min-w-0 flex-col gap-4">
        <FormationSection record={record} mySide={meta.mySide} artOf={artOf} />
        <PrepComparison record={record} meta={meta} terms={terms} />
        <RoundsSection record={record} mySide={meta.mySide} />
        <RawJsonEditor record={record} onApply={setRecord} />
        {!isNew && (
          <Card className="flex flex-col gap-2 p-4">
            <ShareButton id={currentId!} token={token} shared={shared} title={record.header.title ?? "Battle report"} onChange={setShared} />
            <div className={cx("grid gap-2", wide && "grid-cols-2")}>
              {wide && <BigButton variant="quiet" onClick={() => go("save")}>Edit tags</BigButton>}
              {sheetUrl ? (
                <a href={sheetUrl} target="_blank" rel="noreferrer" className="inline-flex h-12 items-center justify-center rounded-lg border border-line-strong bg-surface-raised text-[15px] font-semibold text-ink no-underline">Frame sheet</a>
              ) : (
                <BigButton variant="quiet" disabled>No frame sheet</BigButton>
              )}
            </div>
            {confirmDelete ? (
              <div role="alertdialog" aria-label="Delete battle?" className="flex flex-col gap-2 rounded-lg border border-neg p-3">
                <div className="font-semibold text-ink">Delete "{record.header.title ?? "this battle"}"?</div>
                <div className="text-[13px] leading-[18px] text-ink-muted">Removes the record, its overview and frame sheet, and takes it out of model tuning. This can't be undone.</div>
                <div className="grid grid-cols-2 gap-2">
                  <BigButton variant="quiet" onClick={() => setConfirmDelete(false)}>Keep</BigButton>
                  <button onClick={() => void doDelete()} className="h-12 cursor-pointer rounded-lg bg-neg font-semibold text-on-ink">Delete</button>
                </div>
              </div>
            ) : (
              <button onClick={() => setConfirmDelete(true)} className="h-11 cursor-pointer text-sm font-semibold text-neg">Delete battle</button>
            )}
          </Card>
        )}
      </div>
    );
    body = (
      <div className="flex flex-col gap-4 pb-36 lg:pb-0">
        <BattleHeader
          record={record}
          meta={meta}
          source={!isNew && source ? `${kindLabel(meta.kind)} · read by ${source.model ?? "Claude"} · ${source.frames} frames` : undefined}
        />
        <nav aria-label="Sections" className="sticky top-[57px] z-10 -mx-4 flex gap-1.5 overflow-x-auto border-b border-line bg-bg/95 px-4 py-2 backdrop-blur md:top-[61px]">
          {[
            ["#formation", "Formation"],
            ["#prep", "Prep"],
            ["#rounds", "Rounds"],
          ].map(([h, l]) => (
            <button key={h} onClick={() => scrollToAnchor(h)} className="h-9 shrink-0 cursor-pointer rounded-full border border-line-strong px-3.5 text-[13px] text-ink">{l}</button>
          ))}
          {!wide && (
            <button onClick={() => go("overview")} className="h-9 shrink-0 cursor-pointer rounded-full border border-line-strong px-3.5 text-[13px] text-ink">Overview{overview ? (stale ? " ·  out of date" : "") : ""}</button>
          )}
        </nav>
        {wide ? (
          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
            {sections}
            <aside aria-label="AI overview" className="flex flex-col gap-3 xl:sticky xl:top-[120px]">
              <div className="flex items-center justify-between">
                <Lbl>Overview</Lbl>
              </div>
              {overviewPanel(false)}
            </aside>
          </div>
        ) : (
          sections
        )}
        {(isNew || !wide) && (
          <ActionBar>
            <BigButton variant="quiet" onClick={() => (wide ? void doExplain() : go("overview"))} disabled={wide && (!!overview || ovStatus.kind === "writing")} className="flex-1">
              {overview ? "Overview" : "Explain battle"}
            </BigButton>
            <BigButton onClick={() => go("save")} className="flex-1">{isNew ? "Tag & save" : "Edit tags"}</BigButton>
          </ActionBar>
        )}
      </div>
    );
  } else if (view === "overview" && record) {
    body = (
      <div className="flex flex-col gap-4 pb-36 lg:pb-0">
        {overviewPanel(false)}
        <ActionBar>
          <BigButton variant="quiet" onClick={() => go("battle")} className="flex-1">Review</BigButton>
          <BigButton onClick={() => go("save")} className="flex-1">{isNew ? "Tag & save" : "Edit tags"}</BigButton>
        </ActionBar>
      </div>
    );
  } else if (view === "save" && record) {
    body = (
      <div className="flex flex-col gap-5 pb-36 lg:pb-0">
        <TagForm meta={meta} setMeta={setMeta} dragons={record.dragons} guessed={guessed} setGuessed={setGuessed} dragonNames={catalog.map((d) => d.name)} />
        {isNew && included.length > 0 && (
          <div className="rounded-xl border border-line bg-surface px-3 py-3 text-xs leading-4 text-ink-muted">The {included.length}-frame sheet is saved with the record so you can check the reading later.</div>
        )}
        {saveNote && (
          <Notice
            tone={saveNote.tone === "ok" ? (saveNote.text.startsWith("Saved") ? "ok" : "info") : "warn"}
            title={saveNote.text}
            action={
              saveNote.text.startsWith("Saved") ? (
                <>
                  <button onClick={() => go(wide ? "battle" : "overview")} className="cursor-pointer text-[13px] font-semibold text-ink underline">{overview ? "See the overview" : "Explain it"}</button>
                  <button onClick={() => go("saved")} className="cursor-pointer text-[13px] text-ink underline">All saved battles</button>
                </>
              ) : undefined
            }
          />
        )}
        <ActionBar>
          <BigButton onClick={() => void doSave()} disabled={!token || saveNote?.text === "Saving…"}>{currentId ? "Save changes" : "Save battle"}</BigButton>
        </ActionBar>
      </div>
    );
  } else if (view === "saved") {
    body = (
      <div className="flex flex-col gap-4">
        <div className="flex items-baseline justify-between">
          <h1 className="font-display text-2xl font-semibold text-ink">Saved battles</h1>
          <span className="tnum text-xs text-ink-faint">{saved.length} · {saved.filter((s) => s.meta.result === "win").length} wins</span>
        </div>
        {!token ? <TokenCard token={token} onSave={setToken} /> : tokenRejected ? <TokenCard token={token} onSave={setToken} rejected /> : <SavedList rows={saved} currentId={currentId} onOpen={openSaved} />}
        {saved.length > 0 && <ExportMenu rows={saved} />}
      </div>
    );
  } else {
    body = (
      <Notice title="Nothing to show here yet" action={<button onClick={() => go("home", true)} className="cursor-pointer text-[13px] font-semibold text-ink underline">Back to Battles</button>}>
        Choose a recording or open a saved battle.
      </Notice>
    );
  }

  const tokenChip = (
    <button
      onClick={() => go("home")}
      aria-label={token && !tokenRejected ? "Access token: saved" : "Access token: needed"}
      className={cx("flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium", token && !tokenRejected ? "border-line text-ink-muted" : "border-neg text-neg")}
    >
      <TokenIcon /> {token && !tokenRejected ? "Token saved" : "Token needed"}
    </button>
  );

  return (
    <div className="min-h-screen bg-bg pb-24 font-sans text-ink lg:pb-8">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1440px] items-center gap-2 px-4 py-3 md:px-6">
          {view !== "home" && !wide && (
            <button onClick={() => history.back()} aria-label="Back" className="flex size-8 cursor-pointer items-center justify-center rounded-lg text-ink hover:bg-surface-hover">
              <Icon name="chevron" size={16} className="rotate-90" />
            </button>
          )}
          {wide && (
            <nav aria-label="App" className="mr-4 flex items-center gap-1 text-sm">
              <span className="mr-3 font-display text-[15px] font-semibold tracking-[0.06em]">Formation Builder</span>
              <a href="/" className="rounded-md px-3 py-1.5 text-ink-muted no-underline hover:bg-surface-hover hover:text-ink">Builder</a>
              <a href="/#draft" className="rounded-md px-3 py-1.5 text-ink-muted no-underline hover:bg-surface-hover hover:text-ink">Squad draft</a>
              <a href="/battles" aria-current="page" className="rounded-md bg-surface-hover px-3 py-1.5 font-semibold text-ink no-underline">Battle reports</a>
            </nav>
          )}
          <span className="font-display text-[15px] font-semibold tracking-[0.04em]">{wide ? "" : title}</span>
          {step && <span className="ml-auto text-xs text-ink-faint">{step}</span>}
          <span className={cx(step ? "" : "ml-auto")}>{tokenChip}</span>
        </div>
      </header>

      <div className="mx-auto max-w-[1440px] px-4 py-4 md:px-6 lg:grid lg:grid-cols-[300px_minmax(0,1fr)] lg:gap-6">
        {wide && (
          <aside aria-label="Saved battles" className="sticky top-[76px] hidden max-h-[calc(100vh-96px)] flex-col gap-4 overflow-y-auto lg:flex">
            <VideoPicker onFile={openVideo} compact />
            <div className="flex items-baseline justify-between">
              <Lbl>Saved · {saved.length}</Lbl>
            </div>
            <SavedList rows={saved} currentId={currentId} onOpen={openSaved} dense />
            {saved.length > 0 && <ExportMenu rows={saved} />}
          </aside>
        )}
        <main className="min-w-0">
          {wide && view !== "home" && (
            <div className="mb-3 flex items-center gap-3 text-xs text-ink-faint">
              <button onClick={() => go("home")} className="cursor-pointer underline">Battles</button>
              <span>›</span>
              <span className="text-ink-muted">{title}{step ? ` · ${step}` : ""}</span>
            </div>
          )}
          {body}
        </main>
      </div>

      <video ref={vidRef} muted playsInline preload="auto" aria-hidden className="pointer-events-none fixed left-0 top-0 size-2 opacity-0" />
      <input
        ref={fileInput}
        type="file"
        accept="video/*,.mov,.mp4"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void openVideo(f);
          e.target.value = "";
        }}
      />
      <AppNav current="battles" />
    </div>
  );
}

function scrollToAnchor(href: string) {
  const el = document.querySelector(href);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  el.classList.add("bg-surface-hover");
  setTimeout(() => el.classList.remove("bg-surface-hover"), 1400);
}
