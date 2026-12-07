import * as React from "react";
import { cx, nf } from "../ui/format";
import { other, prepAnchor } from "./lib";
import type { Evidence, Overview, SideModel } from "./overview";
import type { Side } from "./scan";
import { BigButton, Lbl } from "./ui";

// The AI overview (design board M6 / the D1 side panel): empty, writing,
// ready, out of date and error states. Evidence chips jump to the matching
// round, Preparations line or formation.

export type OverviewStatus = { kind: "idle" } | { kind: "writing"; startedAt: number } | { kind: "error"; message: string };

export function evidenceHref(e: Evidence): string {
  if (e.kind === "round") return `#round-${String(e.ref).replace(/\D+/g, "") || "1"}`;
  if (e.kind === "prep") return `#${prepAnchor(e.ref)}`;
  return "#formation";
}

function Chip({ e, onJump }: { e: Evidence; onJump: (href: string) => void }) {
  const href = evidenceHref(e);
  return (
    <a
      href={href}
      onClick={(ev) => {
        ev.preventDefault();
        onJump(href);
      }}
      className="tnum inline-flex min-h-8 items-center gap-1 rounded border border-line-strong bg-surface-raised px-2 text-xs text-ink no-underline hover:bg-surface-hover"
    >
      {e.label || e.ref} <span aria-hidden="true" className="text-ink-faint">›</span>
    </a>
  );
}

const WEIGHT = { biggest: "biggest factor", strong: "strong", minor: "minor" } as Record<string, string>;

export function OverviewPanel({
  overview,
  status,
  stale,
  canWrite,
  mySide,
  model,
  onWrite,
  onJump,
  onOpenBuilder,
  compact,
  readOnly,
}: {
  overview: Overview | null;
  status: OverviewStatus;
  stale: boolean;
  canWrite: string | null;
  mySide: Side;
  model: { blue: SideModel | null; red: SideModel | null } | null;
  onWrite: () => void;
  onJump: (href: string) => void;
  onOpenBuilder: (trio: { left: string; vanguard: string; right: string }) => void;
  compact?: boolean;
  /** Public share view: no writing, regenerating or out-of-date nagging. */
  readOnly?: boolean;
}) {
  const [, tick] = React.useState(0);
  React.useEffect(() => {
    if (status.kind !== "writing") return;
    const t = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [status.kind]);
  if (status.kind === "writing")
    return (
      <section aria-busy="true" aria-label="Writing overview" className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
        <div className="flex justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">Writing · {Math.round((Date.now() - status.startedAt) / 1000)} s</span>
          <span className="text-xs text-neg">Keep this tab open</span>
        </div>
        {[90, 100, 70, 85].map((w, i) => (
          <div key={i} className="h-3.5 animate-pulse rounded bg-surface-hover" style={{ width: `${w}%` }} />
        ))}
      </section>
    );
  if (!overview && readOnly) return null;
  if (!overview)
    return (
      <section aria-label="Overview" className="flex flex-col gap-2.5 rounded-xl border border-line bg-surface p-4">
        <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">Overview · not written yet</div>
        <p className="text-sm leading-5 text-ink-muted">Get a plain-language read of why this battle went the way it did, checked against the builder's models.</p>
        {status.kind === "error" && <p role="alert" className="text-[13px] font-semibold text-neg">{status.message}</p>}
        <BigButton onClick={onWrite} disabled={!!canWrite}>{status.kind === "error" ? "Try again" : "Explain this battle"}</BigButton>
        <span className="text-center text-xs text-ink-faint">{canWrite ?? "About 30 s · ~3¢ · saved with the battle"}</span>
      </section>
    );
  const d = overview.data;
  const mine = model?.[mySide] ?? null, theirs = model?.[other(mySide)] ?? null;
  const winner = d.verdict?.winner;
  const verdictTag = winner === "unknown" || !winner ? "Result unclear" : winner === mySide ? "Win · you" : "Loss · you";
  const factors = compact ? (d.factors ?? []).slice(0, 3) : (d.factors ?? []);
  return (
    <section aria-label="AI overview" className="flex flex-col gap-4">
      {stale && !readOnly && (
        <div role="status" className="flex items-center justify-between gap-3 rounded-lg border border-neg/60 bg-neg/10 px-3 py-2.5 text-[13px] leading-[18px]">
          <span>
            <b className="text-neg">Out of date.</b> The battle or its tags changed after this was written.
          </span>
          <button onClick={onWrite} disabled={!!canWrite} className="shrink-0 cursor-pointer font-semibold text-ink underline disabled:opacity-40">Update</button>
        </div>
      )}
      {status.kind === "error" && <p role="alert" className="text-[13px] font-semibold text-neg">{status.message}</p>}
      <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-4">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">Verdict</span>
          <span className={cx("text-xs font-semibold", winner === mySide ? "text-pos" : winner && winner !== "unknown" ? "text-neg" : "text-ink-muted")}>{verdictTag}</span>
        </div>
        <p className="font-display text-lg font-semibold leading-6 text-ink">{d.verdict?.headline ?? "No verdict."}</p>
      </div>

      {factors.length > 0 && (
        <div className="flex flex-col gap-2">
          <Lbl>Why · {factors.length} factors</Lbl>
          {factors.map((f, i) => (
            <details key={i} open={i === 0} className="rounded-xl border border-line bg-surface">
              <summary className="flex cursor-pointer list-none flex-col gap-1 px-4 py-3">
                <span className="flex items-center gap-2">
                  {f.tag && <span className="rounded bg-surface-hover px-1.5 text-[11px] font-semibold leading-4 text-ink-muted">{f.tag}</span>}
                  {f.weight && <span className="text-[11px] text-ink-faint">{WEIGHT[f.weight] ?? f.weight}</span>}
                </span>
                <span className="text-sm font-semibold leading-5 text-ink">{f.title}</span>
              </summary>
              <div className="flex flex-col gap-2 px-4 pb-3.5">
                {f.body && <p className="text-[13px] leading-[19px] text-ink-muted">{f.body}</p>}
                {!!f.evidence?.length && (
                  <div className="flex flex-wrap gap-1.5">
                    {f.evidence.map((e, j) => (
                      <Chip key={j} e={e} onJump={onJump} />
                    ))}
                  </div>
                )}
              </div>
            </details>
          ))}
        </div>
      )}

      {!compact && !!d.turningPoints?.length && (
        <div className="flex flex-col gap-2">
          <Lbl>Turning points</Lbl>
          <ol className="flex flex-col gap-3 border-l border-line-strong pl-4">
            {d.turningPoints.map((t, i) => (
              <li key={i} className="flex flex-col items-start gap-1.5">
                <Chip e={{ kind: "round", ref: String(t.round ?? 1), label: t.label ?? `Round ${t.round}` }} onJump={onJump} />
                <span className="text-[13px] leading-[18px] text-ink-muted">{t.text}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {(d.modelCheck || mine || theirs) && (
        <div className="flex flex-col gap-2.5 rounded-xl border border-line bg-surface p-4">
          <div className="flex items-center justify-between">
            <Lbl>Model check</Lbl>
            {d.modelCheck?.hit != null && <span className={cx("text-xs font-semibold", d.modelCheck.hit ? "text-pos" : "text-neg")}>{d.modelCheck.hit ? "Predicted" : "Missed"}</span>}
          </div>
          {!compact && (
            <div className="tnum grid grid-cols-2 gap-2 text-sm">
              <div className="rounded-lg bg-surface-sunken px-3 py-2">
                <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">Power score</div>
                <div>
                  <b className="text-ink">{mine ? nf.format(mine.powerScore) : "—"}</b> <span className="text-ink-faint">vs {theirs ? nf.format(theirs.powerScore) : "—"}</span>
                </div>
              </div>
              <div className="rounded-lg bg-surface-sunken px-3 py-2">
                <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">Combat rating</div>
                <div>
                  <b className="text-ink">{mine?.combatRating ?? "—"}</b> <span className="text-ink-faint">vs {theirs?.combatRating ?? "—"}</span>
                </div>
              </div>
            </div>
          )}
          {d.modelCheck?.note && <p className="text-[13px] leading-[18px] text-ink-muted">{d.modelCheck.note}</p>}
          {!mine || !theirs ? <p className="text-xs text-ink-faint">{!mine && !theirs ? "Neither formation" : !mine ? "Your formation" : "The enemy formation"} couldn't be scored (a dragon isn't in the catalog, or habit data hadn't loaded).</p> : null}
        </div>
      )}

      {!!d.tryNext?.length && (
        <div className="flex flex-col gap-2">
          <Lbl>What to try next</Lbl>
          <ul className="flex flex-col gap-2">
            {d.tryNext.map((t, i) => (
              <li key={i} className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface px-4 py-3 text-[13px] leading-[18px]">
                <span>
                  <b className="text-ink">{t.title}</b> <span className="text-ink-muted">{t.body}</span>
                </span>
                {t.builder && (
                  <button onClick={() => onOpenBuilder(t.builder!)} className="self-start text-[13px] font-semibold text-ink underline">
                    Open {t.builder.left} · {t.builder.vanguard} · {t.builder.right} in the builder
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {!compact && d.confidence && (
        <div className="flex flex-col gap-1 rounded-xl bg-surface-sunken px-4 py-3 text-xs leading-4 text-ink-muted">
          <div className="flex justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">Confidence</span>
            <span className="font-semibold capitalize text-ink">{d.confidence.level}</span>
          </div>
          {!!d.confidence.caveats?.length && <span>{d.confidence.caveats.join(" · ")}</span>}
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <span className="tnum text-xs text-ink-faint">
          Written {new Date(overview.writtenAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })} · {overview.model} · {Math.round(overview.ms / 1000)} s · {(overview.inputTokens / 1000).toFixed(1)}k in / {(overview.outputTokens / 1000).toFixed(1)}k out
        </span>
        {!stale && !readOnly && (
          <button onClick={onWrite} disabled={!!canWrite} className="shrink-0 cursor-pointer text-xs font-semibold text-ink underline disabled:opacity-40">
            Regenerate
          </button>
        )}
      </div>
    </section>
  );
}
