import { useQuery } from "convex/react";
import * as React from "react";
import { api } from "../../convex/_generated/api";
import { useCatalog } from "../hooks/useCatalog";
import { useHabitSkills } from "../hooks/useHabitSkills";
import { toUiDragon } from "../ui/adapt";
import { kindLabel } from "./lib";
import { buildContext, type Overview } from "./overview";
import { OverviewPanel } from "./overviewPanel";
import { BattleHeader, FormationSection, PrepComparison, RoundsSection } from "./review";
import type { BattleMeta, BattleRecord } from "./scan";
import { Lbl, Notice } from "./ui";

// /b/<id>: a battle its owner shared, read-only and with no token. Shows the
// same review sections and the saved overview; nothing can be edited here.

export function SharedBattle({ id }: { id: string }) {
  const row = useQuery(api.battleReports.getShared, { id });
  const { catalog } = useCatalog();
  const { skills } = useHabitSkills();
  const byName = React.useMemo(() => new Map(catalog.map((d) => [d.name.toLowerCase(), d])), [catalog]);
  const record = React.useMemo<BattleRecord | null>(
    () => (row ? { header: row.header, commanders: row.commanders, start: row.start, modifiers: row.modifiers, rounds: row.rounds, dragons: row.dragons ?? [], formation: row.formation, other: row.other } : null),
    [row]
  );
  const meta = row?.meta as BattleMeta | undefined;
  const ctx = React.useMemo(() => (record && meta ? buildContext({ record, meta, catalog, skills, overrides: {}, roster: [] }) : null), [record, meta, catalog, skills]);
  const terms = React.useMemo(() => {
    const t = new Set<string>();
    for (const r of record?.dragons ?? []) {
      const d = byName.get(r.name.toLowerCase());
      if (d) {
        t.add(d.breed);
        t.add(`${d.rarity} dragons`);
      }
      if (r.troopType) t.add(r.troopType);
    }
    return [...t];
  }, [record, byName]);
  const artOf = React.useCallback((name: string) => {
    const d = byName.get(name.toLowerCase());
    return d ? toUiDragon(d) : undefined;
  }, [byName]);
  const jump = (href: string) => document.querySelector(href)?.scrollIntoView({ behavior: "smooth", block: "start" });
  React.useEffect(() => {
    if (row?.header.title) document.title = `${row.header.title} · Dragonfire battle report`;
  }, [row]);

  return (
    <div className="min-h-screen bg-bg pb-10 font-sans text-ink">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1200px] items-center gap-3 px-4 py-3 md:px-6">
          <span className="font-display text-[15px] font-semibold tracking-[0.04em]">Shared battle report</span>
          <a href="/" className="ml-auto text-xs text-ink-muted underline">Formation Builder</a>
        </div>
      </header>
      <main className="mx-auto flex max-w-[1200px] flex-col gap-4 px-4 py-4 md:px-6">
        {row === undefined ? (
          <div className="flex flex-col gap-3" aria-busy="true">
            {[120, 260, 220].map((h, i) => (
              <div key={i} className="animate-pulse rounded-xl bg-surface" style={{ height: h }} />
            ))}
          </div>
        ) : !row || !record || !meta ? (
          <Notice tone="warn" title="This battle isn't available" action={<a href="/" className="text-[13px] font-semibold text-ink underline">Open the Formation Builder</a>}>
            The link may be wrong, or its owner stopped sharing it.
          </Notice>
        ) : (
          <>
            <BattleHeader record={record} meta={meta} source={`${kindLabel(meta.kind)} · read by ${row.source.model ?? "Claude"} · shared read-only`} />
            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
              <div className="flex min-w-0 flex-col gap-4">
                <FormationSection record={record} mySide={meta.mySide} artOf={artOf} />
                <PrepComparison record={record} meta={meta} terms={terms} />
                <RoundsSection record={record} mySide={meta.mySide} />
                {meta.notes && (
                  <section className="rounded-xl border border-line bg-surface p-4">
                    <Lbl>Player's notes</Lbl>
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-5 text-ink-muted">{meta.notes}</p>
                  </section>
                )}
              </div>
              {row.overview && (
                <aside aria-label="AI overview" className="flex flex-col gap-3 lg:sticky lg:top-[72px]">
                  <Lbl>Overview</Lbl>
                  <OverviewPanel
                    overview={row.overview as Overview}
                    status={{ kind: "idle" }}
                    stale={false}
                    canWrite="read-only"
                    mySide={meta.mySide}
                    model={ctx?.model ?? null}
                    onWrite={() => {}}
                    onJump={jump}
                    onOpenBuilder={(t) => (window.location.href = `/?${new URLSearchParams({ left: t.left, vg: t.vanguard, right: t.right })}`)}
                    readOnly
                  />
                </aside>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
