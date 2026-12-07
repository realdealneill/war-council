import * as React from "react";
import type { Dragon as UiDragon } from "../ui/types";
import { DragonAvatar } from "../ui/DragonArt";
import { cx, nf } from "../ui/format";
import { FAMILY_ORDER, PVP_HIDDEN, other, prepAnchor, prepRows, roundRows, type PrepRow } from "./lib";
import { LANES, emptyRecord, merge, startOf, type BattleDragon, type BattleMeta, type BattleRecord, type Side } from "./scan";
import { Card, Lbl, ResultBadge, Seg, SideDot, inputCls } from "./ui";

// The review screen's sections: header, formation, Preparations, rounds and
// the raw-JSON fix-up. Used for a fresh read and for a saved battle.

const fmt = (n: number | null | undefined) => (n == null ? "—" : nf.format(n));
const LANE_SHORT = { left: "Left", vanguard: "Vanguard", right: "Right" } as const;

export function BattleHeader({ record, meta, source, aside }: { record: BattleRecord; meta: BattleMeta; source?: string; aside?: React.ReactNode }) {
  const h = record.header;
  const them = other(meta.mySide);
  const sides: [Side, string][] = [
    [meta.mySide, "You"],
    [them, "Enemy"],
  ];
  return (
    <Card aria-label="Battle header" className="flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {source && <div className="tnum mb-1 text-xs leading-4 text-ink-faint">{source}</div>}
          <h1 className="font-display text-xl font-semibold leading-7 text-ink md:text-2xl">{h.title ?? "Untitled battle"}</h1>
          <div className="tnum text-xs leading-4 text-ink-muted">{[h.location, h.timestampUtc].filter(Boolean).join(" · ") || "No location or time read"}</div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <ResultBadge result={meta.result} />
          {aside}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {sides.map(([s, who]) => (
          <div key={s} className={cx("min-w-0 rounded-lg border px-3 py-2", s === "blue" ? "border-side-blue/40" : "border-side-red/40")}>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
              <SideDot side={s} />
              {who} · {s === "blue" ? "Blue" : "Red"}
            </div>
            <div className="truncate text-xs leading-4 text-ink-muted">{record.commanders[s] ?? "Not read"}</div>
          </div>
        ))}
      </div>
    </Card>
  );
}

function Stars({ n }: { n: number | null }) {
  if (n == null) return <span className="text-ink-faint">★?</span>;
  return <span className="tnum">★{n}</span>;
}

function LaneCard({ d, lane, art }: { d: BattleDragon | undefined; lane: (typeof LANES)[number]; art?: UiDragon }) {
  if (!d)
    return (
      <div className="flex min-h-[132px] flex-col items-center justify-center rounded-lg border border-dashed border-line px-1 text-center text-[11px] text-ink-faint">
        <span className="font-semibold uppercase tracking-[0.08em]">{LANE_SHORT[lane]}</span>Not read
      </div>
    );
  const good = d.affinity === "+";
  const bonus = good ? `${d.troopType ?? "Troop"} +20%` : d.affinity === "-" ? "No bonus · dislikes" : (d.statBonus ?? "No bonus");
  return (
    <div className="flex min-w-0 flex-col items-center gap-1 rounded-lg border border-line bg-surface-raised px-1.5 py-2.5 text-center">
      <span className="text-[10px] font-semibold uppercase leading-3 tracking-[0.08em] text-ink-faint">{LANE_SHORT[lane]}</span>
      {art ? (
        <DragonAvatar dragon={art} size={44} />
      ) : (
        <span className="flex size-11 items-center justify-center rounded-md border border-line-strong font-display text-base font-semibold text-ink-muted">{d.name.slice(0, 2)}</span>
      )}
      <div className="w-full truncate font-display text-[13px] font-semibold leading-4 text-ink">{d.name}</div>
      <div className="tnum text-[11px] leading-4 text-ink-muted">
        <Stars n={d.stars} /> <span className="text-ink-faint">Lv {d.level ?? "?"}</span>
      </div>
      <div className={cx("text-[11px] leading-[14px]", good ? "font-semibold text-pos" : "text-ink-faint")}>{bonus}</div>
    </div>
  );
}

export function SideStrip({ record, side, who }: { record: BattleRecord; side: Side; who: string }) {
  const st = startOf(record, side);
  const pct = st?.troops != null && st.max ? st.troops / st.max : null;
  const adv = st?.advantage ?? null;
  const advGood = adv ? !/dis/i.test(adv) : null;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-1.5 font-semibold text-ink">
          <SideDot side={side} /> {who}
        </span>
        {adv && <span className={cx("font-semibold", advGood ? "text-pos" : "text-neg")}>{adv}</span>}
      </div>
      {st ? (
        <>
          <div className="tnum flex justify-between text-xs leading-4 text-ink-muted">
            <span>Started with · {st.troopType ?? "?"}</span>
            <span>
              <b className="text-ink">{fmt(st.troops)}</b> / {fmt(st.max)}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-hover">
            <div className={cx("h-full", side === "blue" ? "bg-side-blue" : "bg-side-red")} style={{ width: `${Math.min(100, (pct ?? 1) * 100)}%` }} />
          </div>
          {pct != null && pct < 0.9 && <div className="text-xs font-semibold text-neg">Under-stocked: {Math.round(pct * 100)}% of max</div>}
        </>
      ) : (
        <div className="text-xs text-ink-faint">Starting troops not read</div>
      )}
    </div>
  );
}

export function FormationSection({ record, mySide, artOf }: { record: BattleRecord; mySide: Side; artOf: (name: string) => UiDragon | undefined }) {
  const order: [Side, string][] = [
    [other(mySide), "Enemy"],
    [mySide, "You"],
  ];
  return (
    <Card id="formation" aria-label="Formation" className="flex scroll-mt-28 flex-col gap-4 p-4">
      <Lbl>Formation</Lbl>
      {!record.dragons.length && <p className="text-sm text-ink-muted">No Troop Formation read. Start the recording on the Troop Formation screen to capture both sides' dragons.</p>}
      {order.map(([s, who]) => (
        <div key={s} className="flex flex-col gap-2.5">
          <SideStrip record={record} side={s} who={`${who} · ${s === "blue" ? "Blue" : "Red"}`} />
          {record.dragons.length > 0 && (
            <div className="grid grid-cols-3 gap-2">
              {LANES.map((l) => {
                const d = record.dragons.find((x) => x.side === s && x.lane === l);
                return <LaneCard key={l} d={d} lane={l} art={d ? artOf(d.name) : undefined} />;
              })}
            </div>
          )}
        </div>
      ))}
      <details className="rounded-lg border border-line bg-surface-sunken px-3 py-2 text-xs text-ink-muted">
        <summary className="cursor-pointer font-semibold text-ink-muted">Per-dragon battle stats · coming soon</summary>
        <p className="mt-1.5 leading-4">Kills, ending troops, Command kills, recovered troops and basic attacks need a per-dragon screen we don't read yet. They'll fill in here.</p>
      </details>
    </Card>
  );
}

// ---------- Preparations
type PrepMode = "relevant" | "gaps" | "family";

function fmtMod(r: PrepRow, which: "mine" | "theirs") {
  const m = r[which];
  if (!m) return "—";
  if (m.value == null) return "text";
  return `${m.arrow === "down" ? "↓" : m.arrow === "up" ? "↑" : ""}${m.value}`;
}

function PrepLine({ r }: { r: PrepRow }) {
  const g = r.gap;
  return (
    <div id={prepAnchor(r.label)} className="tnum grid scroll-mt-28 grid-cols-[minmax(0,1fr)_52px_52px_56px] items-baseline gap-2 border-b border-line py-2 text-[13px] leading-[18px] last:border-b-0 target:bg-surface-hover">
      <span className="min-w-0">
        {r.label}
        {r.incoming && <span className="text-ink-faint"> · less is better</span>}
      </span>
      <span className="text-right text-ink">{fmtMod(r, "mine")}</span>
      <span className="text-right text-ink-muted">{fmtMod(r, "theirs")}</span>
      <span className={cx("text-right font-semibold", g == null ? "text-ink-faint" : g > 0 ? "text-pos" : g < 0 ? "text-neg" : "text-ink-muted")}>{g == null ? "—" : `${g > 0 ? "+" : g < 0 ? "−" : ""}${Math.abs(g).toFixed(1)}`}</span>
    </div>
  );
}

export function PrepComparison({ record, meta, terms }: { record: BattleRecord; meta: BattleMeta; terms: string[] }) {
  const [mode, setMode] = React.useState<PrepMode>("relevant");
  const [all, setAll] = React.useState(false);
  const [showHidden, setShowHidden] = React.useState(meta.kind !== "pvp");
  const rows = React.useMemo(() => prepRows(record, meta.mySide, terms), [record, meta.mySide, terms]);
  if (!rows.length)
    return (
      <Card id="prep" aria-label="Preparations" className="scroll-mt-28 p-4">
        <Lbl>Preparations</Lbl>
        <p className="mt-2 text-sm text-ink-muted">No Preparations lines read.</p>
      </Card>
    );
  const hidden = rows.filter((r) => PVP_HIDDEN.includes(r.family));
  const shown = showHidden ? rows : rows.filter((r) => !PVP_HIDDEN.includes(r.family));
  const both = rows.filter((r) => r.gap != null);
  const behind = both.filter((r) => r.gap! < 0).length;
  const absGap = (r: PrepRow) => Math.abs(r.gap ?? 0);
  const sorted =
    mode === "gaps"
      ? [...shown].sort((a, b) => absGap(b) - absGap(a))
      : mode === "relevant"
        ? [...shown].sort((a, b) => Number(b.relevant) - Number(a.relevant) || absGap(b) - absGap(a))
        : shown;
  const firstN = mode === "relevant" ? Math.max(6, shown.filter((r) => r.relevant).length) : 8;
  const visible = all || mode === "family" ? sorted : sorted.slice(0, Math.min(firstN, 12));
  const groups = mode === "family" ? FAMILY_ORDER.map((f) => [f, visible.filter((r) => r.family === f)] as const).filter(([, rs]) => rs.length) : [["", visible] as const];
  return (
    <Card id="prep" aria-label="Preparations" className="flex scroll-mt-28 flex-col gap-3 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <Lbl>Preparations</Lbl>
        <span className="tnum text-xs text-ink-muted">{both.length ? `Enemy ahead on ${behind} of ${both.length}` : `${rows.length} lines`}</span>
      </div>
      <Seg
        label="Sort Preparations"
        value={mode}
        onChange={(m) => {
          setMode(m);
          setAll(false);
        }}
        options={[
          { value: "relevant", label: "For these dragons" },
          { value: "gaps", label: "Biggest gaps" },
          { value: "family", label: "By family" },
        ]}
      />
      <p className="text-xs leading-4 text-ink-muted">
        Gap = you − enemy. <span className="text-pos">Green is your edge</span>, <span className="text-neg">amber theirs</span>. On Incoming Damage ↓, a bigger cut is better.
      </p>
      <div>
        <div className="tnum grid grid-cols-[minmax(0,1fr)_52px_52px_56px] gap-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">
          <span>Line</span>
          <span className="text-right">You</span>
          <span className="text-right">Enemy</span>
          <span className="text-right">Gap</span>
        </div>
        {groups.map(([f, rs]) => (
          <div key={f || "all"}>
            {f && <div className="mt-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">{f}</div>}
            {rs.map((r) => (
              <PrepLine key={r.key} r={r} />
            ))}
          </div>
        ))}
        {mode !== "family" && sorted.length > visible.length && (
          <button onClick={() => setAll(true)} className="mt-2 flex min-h-11 w-full cursor-pointer items-center justify-between rounded-lg border border-line bg-surface-raised px-3 text-[13px] text-ink">
            All {sorted.length - visible.length} other lines <span className="font-semibold">Show</span>
          </button>
        )}
      </div>
      {hidden.length > 0 && (
        <button onClick={() => setShowHidden((v) => !v)} className="flex min-h-11 cursor-pointer items-center justify-between rounded-lg bg-surface-sunken px-3 text-xs text-ink-muted">
          <span>
            Siege &amp; non-player lines · {hidden.length}
            {meta.kind === "pvp" && !showHidden ? " · hidden in PvP" : ""}
          </span>
          <span className="font-semibold text-ink">{showHidden ? "Hide" : "Show"}</span>
        </button>
      )}
    </Card>
  );
}

// ---------- Rounds
export function TroopCurve({ record, mySide }: { record: BattleRecord; mySide: Side }) {
  const rows = roundRows(record, mySide);
  const them = other(mySide);
  const W = 320, H = 160;
  const n = Math.max(1, ...record.rounds.map((r) => r.round));
  const x = (i: number) => (i / n) * W;
  const y = (p: number) => (1 - Math.max(0, Math.min(1, p))) * H;
  const series = (s: Side) => {
    const st = startOf(record, s);
    const max = st?.max ?? record.rounds.find((r) => r[s].max)?.[s].max;
    if (!max) return null;
    const pts: [number, number][] = [[0, st?.troops != null ? st.troops / max : 1], ...record.rounds.filter((r) => r[s].troops != null).map((r) => [r.round, r[s].troops! / max] as [number, number])];
    return pts;
  };
  const mine = series(mySide), theirs = series(them);
  const falls = rows.filter((r) => r.mineFell.length && mine).map((r) => {
    const p = mine!.find(([i]) => i === r.round);
    return p ? { x: x(p[0]), y: y(p[1]), name: r.mineFell.join(", ") } : null;
  }).filter(Boolean) as { x: number; y: number; name: string }[];
  const desc = (pts: [number, number][] | null, who: string) => (pts ? `${who} start at ${Math.round(pts[0][1] * 100)}% and end at ${Math.round(pts[pts.length - 1][1] * 100)}%` : `${who}: no data`);
  const color = (s: Side) => (s === "blue" ? "var(--side-blue)" : "var(--side-red)");
  return (
    <div className="rounded-lg border border-line bg-surface-sunken p-3">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted">
        <span className="flex items-center gap-1.5"><SideDot side={mySide} /> You</span>
        <span className="flex items-center gap-1.5"><SideDot side={them} /> Enemy (dashed)</span>
        <span className="ml-auto text-ink-faint">% of max troops</span>
      </div>
      <svg viewBox="-30 -10 362 200" width="100%" role="img" aria-label={`Troops remaining as a share of max. ${desc(mine, "You")}; ${desc(theirs, "the enemy")}.`} className="mx-auto block max-h-72 w-full overflow-visible">
        <g stroke="var(--line)">
          {[0, 0.5, 1].map((p) => (
            <line key={p} x1={0} x2={W} y1={y(p)} y2={y(p)} />
          ))}
        </g>
        <g fill="var(--ink-faint)" fontSize="11" textAnchor="end">
          {[1, 0.5, 0].map((p) => (
            <text key={p} x={-6} y={y(p) + 4}>{p * 100}</text>
          ))}
        </g>
        <g fill="var(--ink-faint)" fontSize="11" textAnchor="middle">
          {Array.from({ length: n + 1 }, (_, i) => i).filter((i) => n <= 6 || i % 2 === 0).map((i) => (
            <text key={i} x={x(i)} y={H + 18}>{i ? `R${i}` : "Start"}</text>
          ))}
        </g>
        {theirs && <polyline fill="none" stroke={color(them)} strokeWidth={2} strokeDasharray="5 4" points={theirs.map(([i, p]) => `${x(i)},${y(p)}`).join(" ")} />}
        {mine && <polyline fill="none" stroke={color(mySide)} strokeWidth={2.5} points={mine.map(([i, p]) => `${x(i)},${y(p)}`).join(" ")} />}
        {falls.map((f, i) => (
          <g key={i}>
            <circle cx={f.x} cy={f.y} r={5} fill="var(--bg)" stroke="var(--neg)" strokeWidth={2} />
            <text x={Math.min(f.x, W - 24)} y={f.y - 10} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--neg)">{f.name}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}

export function RoundsSection({ record, mySide }: { record: BattleRecord; mySide: Side }) {
  const rows = roundRows(record, mySide);
  if (!rows.length)
    return (
      <Card id="rounds" aria-label="Rounds" className="scroll-mt-28 p-4">
        <Lbl>Rounds</Lbl>
        <p className="mt-2 text-sm text-ink-muted">No rounds read yet. Make sure the video scrolls down through the round panels.</p>
      </Card>
    );
  const maxLost = Math.max(1, ...rows.flatMap((r) => [r.mineLost ?? 0, r.theirsLost ?? 0]));
  const bar = (v: number | null, s: Side) => (
    <span className="mt-1 block h-1 overflow-hidden rounded-full bg-surface-hover">
      <span className={cx("block h-full", s === "blue" ? "bg-side-blue" : "bg-side-red")} style={{ width: `${((v ?? 0) / maxLost) * 100}%` }} />
    </span>
  );
  const them = other(mySide);
  const leftover = record.other.filter((o) => !/^Round\s+\d+\s*:/i.test(o));
  return (
    <Card id="rounds" aria-label="Rounds" className="flex scroll-mt-28 flex-col gap-3 p-4">
      <div className="flex items-baseline justify-between">
        <Lbl>Rounds</Lbl>
        <span className="tnum text-xs text-ink-muted">{rows.length} rounds</span>
      </div>
      <TroopCurve record={record} mySide={mySide} />
      <div>
        <div className="grid grid-cols-[28px_minmax(0,1fr)_minmax(0,1fr)] gap-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">
          <span>Rd</span>
          <span>Your losses</span>
          <span>Enemy losses</span>
        </div>
        {rows.map((r) => (
          <div key={r.round} id={`round-${r.round}`} className="tnum grid scroll-mt-28 grid-cols-[28px_minmax(0,1fr)_minmax(0,1fr)] gap-x-3 border-b border-line py-2 text-[13px] leading-[18px] last:border-b-0 target:bg-surface-hover">
            <span className="font-semibold text-ink-muted">{r.round}</span>
            <span className="min-w-0">
              <span className="flex justify-between gap-1">
                <span>{r.mineLost ? `−${fmt(r.mineLost)}` : fmt(r.mineLost)}</span>
                <span className="text-ink-faint">{fmt(r.mineLeft)}</span>
              </span>
              {bar(r.mineLost, mySide)}
            </span>
            <span className="min-w-0">
              <span className="flex justify-between gap-1">
                <span>{r.theirsLost ? `−${fmt(r.theirsLost)}` : fmt(r.theirsLost)}</span>
                <span className="text-ink-faint">{fmt(r.theirsLeft)}</span>
              </span>
              {bar(r.theirsLost, them)}
            </span>
            {(r.mineFell.length > 0 || r.theirsFell.length > 0) && (
              <span className="col-span-2 col-start-2 mt-1 text-xs font-semibold text-neg">
                {r.mineFell.length > 0 && <>Your {r.mineFell.join(", ")} fell · {r.mineMarkers} of 3 left</>}
                {r.mineFell.length > 0 && r.theirsFell.length > 0 && " · "}
                {r.theirsFell.length > 0 && <span className="text-ink-muted">Their {r.theirsFell.join(", ")} fell</span>}
              </span>
            )}
          </div>
        ))}
        <p className="mt-2 text-xs leading-4 text-ink-faint">Round 1 counts from the troops each side started with, so an under-stocked army isn't shown as a loss.</p>
      </div>
      {leftover.length > 0 && (
        <div className="rounded-lg bg-surface-sunken px-3 py-2 text-xs leading-4 text-ink-muted">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">Other text read</div>
          {leftover.map((o, i) => (
            <div key={i}>{o}</div>
          ))}
        </div>
      )}
    </Card>
  );
}

export function RawJsonEditor({ record, onApply }: { record: BattleRecord; onApply: (r: BattleRecord) => void }) {
  const [text, setText] = React.useState(() => JSON.stringify(record, null, 2));
  const [note, setNote] = React.useState<{ t: string; err?: boolean } | null>(null);
  React.useEffect(() => setText(JSON.stringify(record, null, 2)), [record]);
  return (
    <details className="rounded-xl border border-line bg-surface">
      <summary className="flex min-h-11 cursor-pointer items-center px-4 text-[13px] text-ink-muted">Fix something by hand · edit raw JSON</summary>
      <div className="flex flex-col gap-2 px-4 pb-4">
        <textarea aria-label="Raw battle JSON" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} className={cx(inputCls, "h-72 py-2 font-mono text-xs leading-4")} />
        <div className="flex items-center gap-3">
          <button
            className="h-10 cursor-pointer rounded-lg border border-line-strong bg-surface-raised px-3 text-sm text-ink"
            onClick={() => {
              try {
                onApply(merge(emptyRecord(), JSON.parse(text)));
                setNote({ t: "Applied." });
              } catch (e) {
                setNote({ t: `That isn't valid JSON: ${(e as Error).message}`, err: true });
              }
            }}
          >
            Apply edits
          </button>
          {note && <span className={cx("text-xs", note.err ? "text-neg" : "text-pos")}>{note.t}</span>}
        </div>
      </div>
    </details>
  );
}
