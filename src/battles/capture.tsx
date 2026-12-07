import * as React from "react";
import { Icon } from "../ui/Icon";
import { cx } from "../ui/format";
import type { BattleRecord, KeptFrame, Rotation } from "./scan";
import { ActionBar, BigButton, Card, Lbl, Notice, Seg, inputCls } from "./ui";

// Capture flow: how to record, choose a video, the access token, frame
// picking and reading progress (design boards M1–M3).

export function RecordGuide({ defaultOpen }: { defaultOpen: boolean }) {
  return (
    <details open={defaultOpen} className="group rounded-xl border border-line bg-surface">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4">
        <Lbl>How to record</Lbl>
        <span className="flex items-center gap-1 text-xs text-ink-faint">
          about 30 s <Icon name="chevron" size={12} className="transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <div className="flex flex-col gap-3 px-4 pb-4">
        <ol className="flex flex-col gap-3">
          {[
            <>Open the battle report and start a screen recording on <b>Troop Formation</b>. Hold still for a second.</>,
            <>Tap <b>Preparations</b> in the sidebar.</>,
            <>Scroll slowly to the very bottom, through every round. Don't expand other sections.</>,
            <>Stop recording, come back here and choose the video.</>,
          ].map((t, i) => (
            <li key={i} className="flex gap-3 text-sm leading-5 text-ink">
              <span className="tnum flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-hover text-xs font-semibold">{i + 1}</span>
              <span>{t}</span>
            </li>
          ))}
        </ol>
        <div className="rounded-lg bg-surface-sunken px-3 py-2.5 text-xs leading-4 text-ink-muted">Portrait recordings of the landscape game are rotated for you.</div>
      </div>
    </details>
  );
}

export function VideoPicker({ onFile, compact }: { onFile: (f: File) => void; compact?: boolean }) {
  const ref = React.useRef<HTMLInputElement>(null);
  const [over, setOver] = React.useState(false);
  return (
    <section
      aria-label="Upload"
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = e.dataTransfer.files[0];
        if (f) onFile(f);
      }}
      className={cx("flex flex-col items-center gap-3 rounded-xl border-[1.5px] border-dashed bg-surface-sunken text-center", compact ? "px-3 py-4" : "px-4 py-6", over ? "border-ink" : "border-line-strong")}
    >
      {!compact && (
        <>
          <svg width="32" height="32" viewBox="0 0 16 16" fill="none" stroke="var(--ink)" strokeWidth="1.2" strokeLinecap="round" aria-hidden="true">
            <rect x="1.5" y="3.5" width="9" height="9" rx="1.5" />
            <path d="M10.5 6.5l4-2v7l-4-2" />
          </svg>
          <div className="font-semibold text-ink">Choose your recording</div>
          <div className="text-xs leading-4 text-ink-faint">MP4 or MOV · from Photos or Files · stays on your device until you tap Read</div>
        </>
      )}
      <BigButton onClick={() => ref.current?.click()}>{compact ? "New battle" : "Choose recording"}</BigButton>
      {compact && <div className="text-xs text-ink-faint">or drop a recording here</div>}
      <input
        ref={ref}
        type="file"
        accept="video/*,.mov,.mp4"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = "";
        }}
      />
    </section>
  );
}

export function TokenCard({ token, onSave, rejected }: { token: string; onSave: (t: string) => void; rejected?: boolean }) {
  const [draft, setDraft] = React.useState(token);
  if (token && !rejected) return null;
  return (
    <Card aria-label="Access token" className="flex flex-col gap-2.5 border-neg p-4">
      <div className="flex items-center gap-2 font-semibold text-neg">
        <TokenIcon /> {rejected ? "Access token was rejected" : "Add your access token to read and save"}
      </div>
      <div className="text-xs leading-4 text-ink-muted">Enter it once; this browser remembers it. It's the BATTLE_READER_TOKEN set on the backend.</div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(draft.trim());
        }}
      >
        <label className="sr-only" htmlFor="battle-token">Access token</label>
        <input id="battle-token" type="password" autoComplete="off" placeholder="Paste token" value={draft} onChange={(e) => setDraft(e.target.value)} className={inputCls} />
        <button className="h-11 shrink-0 cursor-pointer rounded-lg border border-line-strong bg-surface-raised px-4 text-sm font-medium text-ink">Save</button>
      </form>
    </Card>
  );
}

export const TokenIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
    <circle cx="5.5" cy="10.5" r="3" />
    <path d="M7.7 8.3L14 2M11.5 4.5l1.5 1.5" />
  </svg>
);

// ---------- frames (M2)
export interface FrameItem extends KeptFrame {
  thumb: string;
  on: boolean;
}

export function FramePicker({
  file,
  frames,
  scanP,
  scanMs,
  error,
  rotation,
  every,
  onRotation,
  onEvery,
  onToggle,
  onChangeVideo,
  onRead,
  parts,
  readDisabledReason,
}: {
  file: File | null;
  frames: FrameItem[];
  scanP: number | null;
  scanMs: number | null;
  error: string | null;
  rotation: Rotation;
  every: number;
  onRotation: (r: Rotation) => void;
  onEvery: (e: number) => void;
  onToggle: (i: number) => void;
  onChangeVideo: () => void;
  onRead: () => void;
  parts: number;
  readDisabledReason: string | null;
}) {
  const kept = frames.filter((f) => f.on).length;
  return (
    <div className="flex flex-col gap-4 pb-36 lg:pb-0">
      <Card aria-label="Video" className="flex items-center gap-3 p-3">
        <div className="flex h-16 w-11 shrink-0 items-center justify-center rounded-md border border-line bg-surface-raised">
          <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="var(--ink-muted)" strokeWidth="1.3" aria-hidden="true">
            <path d="M5 3.5l7 4.5-7 4.5z" />
          </svg>
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold text-ink">{file?.name ?? "No video"}</div>
          <div className="tnum text-xs leading-4 text-ink-muted">
            {file ? `${(file.size / 1e6).toFixed(0)} MB · ` : ""}
            {{ ccw: "turned 90° left", cw: "turned 90° right", none: "not rotated", "180": "turned 180°" }[rotation]}
          </div>
        </div>
        <button onClick={onChangeVideo} className="h-9 shrink-0 cursor-pointer rounded-lg border border-line-strong bg-surface-raised px-3 text-[13px] font-medium text-ink">Change</button>
      </Card>

      {error ? (
        <Notice tone="warn" title="This video won't open" action={<button onClick={onChangeVideo} className="cursor-pointer text-[13px] font-semibold text-ink underline">Choose another</button>}>
          {error}
        </Notice>
      ) : scanP != null ? (
        <section aria-live="polite" className="flex flex-col gap-2">
          <div className="flex justify-between text-sm font-semibold text-ink">
            Picking frames… <span className="tnum font-normal text-ink-faint">{Math.round(scanP * 100)}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-hover">
            <div className="h-full bg-ink transition-[width]" style={{ width: `${scanP * 100}%` }} />
          </div>
          <p className="text-xs leading-4 text-ink-faint">Keep this tab open. Usually under a minute.</p>
        </section>
      ) : (
        frames.length > 0 && (
          <section className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between">
              <span className="font-semibold text-pos">✓ {frames.length} frames picked</span>
              {scanMs != null && <span className="tnum text-xs text-ink-faint">took {Math.round(scanMs / 1000)} s</span>}
            </div>
            <p className="text-[13px] leading-[18px] text-ink-muted">One frame every {every === 0.5 ? "half" : every < 0.5 ? "third of a" : "two-thirds of a"} screen of scrolling, plus any jump between screens. Tap a frame that's blurry or shows a menu to leave it out.</p>
          </section>
        )
      )}

      {frames.length > 0 && (
        <section aria-label="Frames" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
          {frames.map((f, i) => (
            <button
              key={i}
              aria-pressed={f.on}
              onClick={() => onToggle(i)}
              className={cx("cursor-pointer overflow-hidden rounded-lg bg-surface text-left", f.on ? "border border-line" : "border-[1.5px] border-dashed border-line-strong")}
            >
              <div className="relative">
                <img src={f.thumb} alt={`Frame ${i + 1} at ${f.t.toFixed(1)} s`} className={cx("block aspect-video w-full object-cover", !f.on && "opacity-35")} />
                <span className="tnum absolute left-1.5 top-1.5 rounded bg-bg/85 px-1.5 text-[11px] font-semibold leading-[18px]">{i + 1}</span>
                {!f.on && <span className="absolute inset-0 flex items-center justify-center text-xs font-semibold text-neg">Left out</span>}
              </div>
              <div className="flex items-center justify-between px-2 py-1.5 text-xs leading-4">
                <span className="tnum text-ink-muted">{f.t.toFixed(1)} s</span>
                <span className={f.on ? "text-pos" : "font-semibold text-neg"}>{f.on ? "Included" : "Excluded"}</span>
              </div>
            </button>
          ))}
        </section>
      )}

      <details className="rounded-xl border border-line bg-surface">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 font-semibold text-ink">
          Picking settings <span className="text-xs font-normal text-ink-faint">{rotation === "ccw" ? "90° L" : rotation} · {every === 0.5 ? "½" : every < 0.5 ? "⅓" : "⅔"} screen</span>
        </summary>
        <div className="flex flex-col gap-4 px-4 pb-4">
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">Rotation</span>
            <Seg label="Rotation" value={rotation} onChange={onRotation} options={[{ value: "ccw", label: "90° L" }, { value: "cw", label: "90° R" }, { value: "none", label: "None" }, { value: "180", label: "180°" }]} />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">Spacing between frames</span>
            <Seg label="Spacing between frames" value={every} onChange={onEvery} options={[{ value: 0.35, label: "⅓ · more" }, { value: 0.5, label: "½ screen" }, { value: 0.7, label: "⅔ · fewer" }]} />
            <span className="text-xs leading-4 text-ink-faint">Changing a setting picks the frames again.</span>
          </div>
        </div>
      </details>

      <ActionBar note={kept ? <><span>{kept} frames · {parts} part{parts === 1 ? "" : "s"}</span><span>about {parts} min · ~{Math.max(3, parts * 3)}¢</span></> : undefined}>
        <BigButton onClick={onRead} disabled={!!readDisabledReason || scanP != null || !kept}>Read battle</BigButton>
      </ActionBar>
      {readDisabledReason && <p className="-mt-2 text-center text-xs text-neg lg:mt-0">{readDisabledReason}</p>}
    </div>
  );
}

// ---------- reading (M3)
export type ReadErrorKind = "token" | "rate" | "parse" | "declined" | "other";
export interface ReadState {
  status: "reading" | "stopped" | "done" | "error";
  part: number; // 0-based part in progress / failed
  parts: number;
  ranges: string[];
  startedAt: number;
  tokensIn: number;
  tokensOut: number;
  model: string | null;
  stopRequested: boolean;
  error?: { kind: ReadErrorKind; message: string };
}

export function errorKind(msg: string): ReadErrorKind {
  const m = msg.toLowerCase();
  if (m.includes("token") && (m.includes("match") || m.includes("isn't set"))) return "token";
  if (m.includes("rate") || m.includes("busy") || m.includes("overloaded") || m.includes("429") || m.includes("529")) return "rate";
  if (m.includes("pars") || m.includes("no json")) return "parse";
  if (m.includes("declined")) return "declined";
  return "other";
}

function useTicker(on: boolean) {
  const [, set] = React.useState(0);
  React.useEffect(() => {
    if (!on) return;
    const t = setInterval(() => set((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [on]);
}

const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;

export function ReadingView({
  read,
  record,
  onStop,
  onRetry,
  onReview,
  onEditFrames,
  onToken,
}: {
  read: ReadState;
  record: BattleRecord | null;
  onStop: () => void;
  onRetry: () => void;
  onReview: () => void;
  onEditFrames: () => void;
  onToken: () => void;
}) {
  useTicker(read.status === "reading");
  const elapsed = Date.now() - read.startedAt;
  const done = read.status === "done" ? read.parts : read.part;
  const left = Math.max(0, read.parts - done);
  const r = record;
  const checks: [string, boolean | null, string][] = [
    ["Header & commanders", r ? !!r.header.title : null, r?.header.title ?? ""],
    ["Formation", r ? r.dragons.length >= 6 : null, r ? `${r.dragons.length} of 6 dragons` : ""],
    ["Starting troops", r ? !!(r.start?.blue.troops != null && r.start?.red.troops != null) : null, r?.start ? "both sides" : ""],
    ["Preparations", r ? r.modifiers.length > 0 : null, r ? `${r.modifiers.length} lines${read.status === "reading" ? " so far…" : ""}` : ""],
    ["Rounds", r ? r.rounds.length > 0 : null, r ? `${r.rounds.length} rounds` : ""],
  ];
  return (
    <div className="flex flex-col gap-4">
      {read.status === "error" && read.error ? (
        <Notice
          tone="warn"
          title={read.error.kind === "token" ? "Access token was rejected" : read.error.kind === "declined" ? "Claude declined to read these frames" : read.error.kind === "parse" ? `Part ${read.part + 1} came back unreadable` : `Part ${read.part + 1} of ${read.parts} didn't finish`}
          action={
            <>
              {read.error.kind === "token" ? (
                <button onClick={onToken} className="h-11 flex-1 cursor-pointer rounded-lg bg-ink px-3 text-sm font-semibold text-on-ink">Update token</button>
              ) : (
                <button onClick={onRetry} className="h-11 flex-1 cursor-pointer rounded-lg bg-ink px-3 text-sm font-semibold text-on-ink">Retry part {read.part + 1}</button>
              )}
              {read.error.kind === "parse" || read.error.kind === "declined" ? (
                <button onClick={onEditFrames} className="h-11 flex-1 cursor-pointer rounded-lg border border-line-strong bg-surface-raised px-3 text-sm text-ink">Edit frames</button>
              ) : (
                done > 0 && <button onClick={onReview} className="h-11 flex-1 cursor-pointer rounded-lg border border-line-strong bg-surface-raised px-3 text-sm text-ink">Review what's read</button>
              )}
            </>
          }
        >
          {read.error.kind === "rate"
            ? `The reader is busy right now. ${done ? `Parts 1–${done} are kept. ` : ""}Wait a minute, then try again.`
            : read.error.kind === "parse"
              ? "The reply couldn't be parsed. Retry usually fixes it; leaving out a blurry frame helps too."
              : read.error.kind === "declined"
                ? "Check the frames show only the battle report, then try again."
                : read.error.kind === "token"
                  ? "Nothing more was read. Re-enter your token; your frames are kept."
                  : read.error.message}
        </Notice>
      ) : (
        <Card aria-label="Reading progress" aria-live="polite" className="flex flex-col gap-3 p-4">
          <div className="flex items-baseline justify-between">
            <div className="font-display text-lg font-semibold leading-6 text-ink">
              {read.status === "done" ? "Read complete" : read.status === "stopped" ? `Stopped after part ${done}` : `Reading part ${read.part + 1} of ${read.parts}`}
            </div>
            <span className="tnum text-xs text-ink-faint">{mmss(elapsed)} elapsed</span>
          </div>
          <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${read.parts}, minmax(0, 1fr))` }} role="img" aria-label={`${done} of ${read.parts} parts done`}>
            {Array.from({ length: read.parts }, (_, i) => (
              <div key={i} className={cx("h-2 rounded", i < done ? "bg-pos" : i === read.part && read.status === "reading" ? "animate-pulse bg-ink" : "bg-surface-hover")} />
            ))}
          </div>
          <div className="tnum grid gap-1 text-[11px] leading-[14px] text-ink-faint" style={{ gridTemplateColumns: `repeat(${read.parts}, minmax(0, 1fr))` }}>
            {read.ranges.map((r, i) => (
              <span key={i} className={i === read.part && read.status === "reading" ? "text-ink" : ""}>{i === 0 ? `Frames ${r}` : r}</span>
            ))}
          </div>
          {read.status === "reading" && (
            <div className="flex items-start gap-2 rounded-lg bg-surface-sunken px-3 py-2.5 text-xs leading-4 text-ink">
              <span className="text-neg" aria-hidden="true">●</span>
              <span>Keep this tab open and your screen on. If you switch to the game, iOS may pause the reading. About {left} minute{left === 1 ? "" : "s"} left.</span>
            </div>
          )}
        </Card>
      )}

      <section aria-label="Read so far" className="flex flex-col gap-2">
        <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">Read so far · kept even if you stop</div>
        <ul className="rounded-xl border border-line bg-surface">
          {checks.map(([label, ok, detail]) => (
            <li key={label} className="flex items-center justify-between gap-3 border-b border-line px-3.5 py-3 text-sm last:border-b-0">
              <span className={ok == null ? "text-ink-muted" : "text-ink"}>{label}</span>
              <span className={cx("tnum truncate text-right", ok ? "text-pos" : ok === false ? "text-ink-muted" : "text-ink-faint")}>{ok == null ? "waiting" : ok ? `✓ ${detail}` : detail || "not yet"}</span>
            </li>
          ))}
        </ul>
        {r && read.status === "reading" && (
          <button onClick={onReview} className="self-start text-[13px] text-ink underline">Peek at the partial review</button>
        )}
      </section>

      {read.status === "reading" && (
        <div className="flex flex-col gap-1.5">
          <BigButton variant="quiet" onClick={onStop} disabled={read.stopRequested}>{read.stopRequested ? "Stopping after this part…" : "Stop after this part"}</BigButton>
          <span className="text-center text-xs text-ink-faint">Keeps what's read. You can review it right away.</span>
        </div>
      )}
      {(read.status === "done" || read.status === "stopped") && <BigButton onClick={onReview}>Review battle</BigButton>}
      {read.model && (
        <div className="tnum text-center text-xs text-ink-faint">
          {read.model} · {read.tokensIn.toLocaleString()} in + {read.tokensOut.toLocaleString()} out tokens{read.status === "reading" ? " so far" : ""}
        </div>
      )}
    </div>
  );
}
