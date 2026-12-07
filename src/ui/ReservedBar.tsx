import * as React from "react";
import type { Reservation } from "../hooks/useReservations";
import type { Dragon } from "./types";
import { Button } from "./Chips";
import { DragonAvatar } from "./DragonArt";
import { Icon } from "./Icon";
import { TROOP_LABEL, cx, nf } from "./format";

// "My formations": the trios set aside so far. Their dragons are left out of
// every recommendation until released. Release one to put its dragons back,
// "Edit" to release it and load it onto the board, or clear them all.

const SEATS = ["Left", "Vanguard", "Right"] as const;

export function ReservedBar({
  reservations,
  dragonById,
  onRelease,
  onEdit,
  onClearAll,
}: {
  reservations: Reservation[];
  dragonById: (id: string) => Dragon | null;
  onRelease: (key: string) => void;
  onEdit: (r: Reservation) => void;
  onClearAll: () => void;
}) {
  const [confirmClear, setConfirmClear] = React.useState(false);
  if (!reservations.length) return null;
  const n = reservations.length;
  return (
    <section className="rounded-lg border border-line bg-surface px-4 pb-3 pt-3" aria-label="My formations">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="flex items-center gap-1.5 font-display text-[13px] font-semibold uppercase tracking-[0.08em] text-ink">
          <Icon name="lock" size={13} /> My formations
        </h2>
        <span className="text-[11px] text-ink-faint">
          {n} reserved · {n * 3} dragons left out of recommendations and drafts
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          {confirmClear ? (
            <>
              <span className="text-[11px] text-ink-muted">Release all {n}?</span>
              <Button size="sm" variant="primary" onClick={() => { onClearAll(); setConfirmClear(false); }}>Release all</Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirmClear(false)}>Keep</Button>
            </>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setConfirmClear(true)}>Clear all</Button>
          )}
        </div>
      </div>
      <ol className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]">
        {reservations.map((r, i) => {
          const ds = r.ids.map(dragonById);
          return (
            <li key={r.key} className="flex min-w-[260px] shrink-0 flex-col gap-2 rounded-md border border-line bg-surface-raised px-3 py-2">
              <div className="flex items-center gap-2 text-[11px] text-ink-faint">
                <span className="font-display text-sm font-semibold text-ink">{i + 1}</span>
                {r.troop && (
                  <span className="flex items-center gap-1">
                    <Icon name={r.troop} size={12} /> {TROOP_LABEL[r.troop]}
                  </span>
                )}
                {r.score != null && <span className="tnum">· {nf.format(Math.round(r.score))}</span>}
                <span className="ml-auto flex gap-0.5">
                  <Button size="sm" variant="ghost" onClick={() => onEdit(r)} title="Release this formation and load it onto the board">
                    Edit
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => onRelease(r.key)} aria-label={`Release formation ${i + 1}`} title="Release: put these dragons back into recommendations">
                    <Icon name="x" size={12} />
                  </Button>
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {ds.map((d, s) => (
                  <div key={s} className="flex min-w-0 items-center gap-1.5">
                    {d && <DragonAvatar dragon={d} size={24} />}
                    <div className="min-w-0 leading-tight">
                      <div className="text-[9px] font-semibold uppercase tracking-[0.08em] text-ink-faint">{SEATS[s]}</div>
                      <div className={cx("truncate text-[12px] font-medium", d ? "text-ink" : "text-ink-faint")}>{d?.name ?? "Unknown"}</div>
                    </div>
                  </div>
                ))}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
