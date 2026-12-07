import * as React from "react";
import type { Doc } from "../../convex/_generated/dataModel";
import { cx } from "../ui/format";
import { kindLabel } from "./lib";
import { csv, download, startOf } from "./scan";
import { ResultBadge } from "./ui";

// Saved battles list + exports (design board M7 and the D1 sidebar).

export type SavedRow = Doc<"battleReports"> & { sheetUrl: string | null };

type Filter = "all" | "pvp" | "pve" | "rally" | "loss";
const FILTERS: [Filter, string][] = [
  ["all", "All"],
  ["pvp", "PvP"],
  ["pve", "PvE"],
  ["rally", "Rally"],
  ["loss", "Losses"],
];

const when = (r: SavedRow) => new Date(r.savedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export function SavedList({ rows, currentId, onOpen, dense }: { rows: SavedRow[]; currentId: string | null; onOpen: (r: SavedRow) => void; dense?: boolean }) {
  const [f, setF] = React.useState<Filter>("all");
  const shown = rows.filter((r) => (f === "all" ? true : f === "loss" ? r.meta.result === "loss" : r.meta.kind === f));
  return (
    <div className="flex flex-col gap-3">
      {!dense && (
        <div role="tablist" aria-label="Filter battles" className="flex gap-1.5 overflow-x-auto pb-1">
          {FILTERS.map(([k, l]) => (
            <button key={k} role="tab" aria-selected={f === k} onClick={() => setF(k)} className={cx("h-9 shrink-0 cursor-pointer rounded-full border px-3.5 text-[13px]", f === k ? "border-ink bg-ink font-semibold text-on-ink" : "border-line-strong text-ink-muted")}>
              {l}
            </button>
          ))}
        </div>
      )}
      {!shown.length && <div className="rounded-xl border border-line bg-surface px-4 py-5 text-center text-[13px] text-ink-faint">{rows.length ? "No battles match this filter." : "No battles saved yet. Your first report shows up here."}</div>}
      <ul className="flex flex-col gap-2">
        {shown.map((r) => {
          const mine = [r.meta.myLeft, r.meta.myVanguard, r.meta.myRight];
          return (
            <li key={r._id}>
              <button
                onClick={() => onOpen(r)}
                aria-current={r._id === currentId ? "true" : undefined}
                className={cx("flex w-full cursor-pointer items-center gap-3 rounded-xl border bg-surface text-left hover:bg-surface-hover", dense ? "px-3 py-2" : "px-3 py-3", r._id === currentId ? "border-ink" : "border-line")}
              >
                {!dense && (
                  <span className="flex shrink-0 -space-x-1.5" aria-hidden="true">
                    {mine.map((m, i) => (
                      <span key={i} className="flex size-8 items-center justify-center rounded-md border border-line-strong bg-surface-raised font-display text-[11px] font-semibold text-ink-muted">
                        {(m || "?").slice(0, 2)}
                      </span>
                    ))}
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-ink">{r.header.title ?? "Untitled battle"}</span>
                  <span className="tnum block truncate text-xs text-ink-faint">
                    {kindLabel(r.meta.kind)} · {when(r)}
                    {!dense && ` · ${r.overview ? "overview" : "no overview"}`}
                  </span>
                </span>
                <ResultBadge result={r.meta.result} />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function ExportMenu({ rows }: { rows: SavedRow[] }) {
  const all = () => download("dragonfire-battles.json", JSON.stringify(rows.map(({ sheetUrl: _u, _creationTime: _c, ...r }) => r), null, 2));
  const dragons = () =>
    download(
      "dragonfire-formations.csv",
      csv([
        ["battle", "title", "kind", "my_side", "result", "side", "lane", "dragon", "level", "stars", "troop", "affinity", "stat_bonus", "total_kills", "ending_troops", "command_kills", "troops_recovered", "basic_attack_kills", "basic_attacks"],
        ...rows.flatMap((s) => (s.dragons ?? []).map((d) => [s._id, s.header.title, s.meta.kind, s.meta.mySide, s.meta.result, d.side, d.lane, d.name, d.level, d.stars, d.troopType, d.affinity, d.statBonus, d.stats.totalKills, d.stats.endingTroops, d.stats.commandKills, d.stats.troopsRecovered, d.stats.basicAttackKills, d.stats.basicAttacks])),
      ])
    );
  const mods = () =>
    download(
      "dragonfire-preparations.csv",
      csv([
        ["battle", "title", "kind", "my_side", "result", "side", "label", "value", "unit", "arrow", "description"],
        ...rows.flatMap((s) => s.modifiers.map((m) => [s._id, s.header.title, s.meta.kind, s.meta.mySide, s.meta.result, m.side, m.label, m.value, m.unit, m.arrow, m.description])),
      ])
    );
  const rounds = () =>
    download(
      "dragonfire-rounds.csv",
      csv([
        ["battle", "title", "kind", "result", "round", "blue_troop", "blue_troops", "blue_max", "blue_dragons", "red_troop", "red_troops", "red_max", "red_dragons"],
        ...rows.flatMap((s) => {
          const b = startOf(s, "blue"), r0 = startOf(s, "red");
          const zero = b || r0 ? [[s._id, s.header.title, s.meta.kind, s.meta.result, 0, b?.troopType, b?.troops, b?.max, null, r0?.troopType, r0?.troops, r0?.max, null]] : [];
          return [...zero, ...s.rounds.map((r) => [s._id, s.header.title, s.meta.kind, s.meta.result, r.round, r.blue.troopType, r.blue.troops, r.blue.max, r.blue.dragonMarkers, r.red.troopType, r.red.troops, r.red.max, r.red.dragonMarkers])];
        }),
      ])
    );
  return (
    <details className="rounded-xl border border-line bg-surface">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 text-sm font-semibold text-ink">
        Export all {rows.length} <span className="text-xs font-normal text-ink-faint">JSON · CSV</span>
      </summary>
      <div className="grid grid-cols-2 gap-2 px-4 pb-4">
        {[
          ["All as JSON", all],
          ["Formations CSV", dragons],
          ["Preparations CSV", mods],
          ["Rounds CSV", rounds],
        ].map(([l, fn]) => (
          <button key={l as string} disabled={!rows.length} onClick={fn as () => void} className="h-11 cursor-pointer rounded-lg border border-line-strong bg-surface-raised text-[13px] text-ink disabled:opacity-40">
            {l as string}
          </button>
        ))}
      </div>
    </details>
  );
}
