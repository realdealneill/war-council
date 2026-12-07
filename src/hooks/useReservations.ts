import * as React from "react";
import type { TroopType } from "../ui/types";

// "My formations": trios the player has settled on and set aside. Their
// dragons drop out of every recommendation, draft and picker until released,
// so the next search only uses what's left. Kept apart from the roster's
// active/benched switch on purpose: clearing reservations never undoes the
// player's own roster edits. Saved in this browser, like the roster.

export interface Reservation {
  key: string;
  /** Seat order: left, vanguard, right. */
  ids: [string, string, string];
  troop: TroopType | null;
  /** Power score when reserved, for reference. */
  score: number | null;
  reservedAt: number;
}

const KEY = "dragonfire.reserved.v1";

function load(): Reservation[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    const data = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(data)) return [];
    return data.filter(
      (r): r is Reservation =>
        !!r && typeof r.key === "string" && Array.isArray(r.ids) && r.ids.length === 3 && r.ids.every((x: unknown) => typeof x === "string")
    );
  } catch {
    return [];
  }
}

export function useReservations() {
  const [reservations, setReservations] = React.useState<Reservation[]>(load);
  React.useEffect(() => {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(reservations));
    } catch {
      // Storage full or blocked: reservations still work for this visit.
    }
  }, [reservations]);
  const reservedIds = React.useMemo(() => new Set(reservations.flatMap((r) => r.ids)), [reservations]);
  const reserve = React.useCallback((ids: [string, string, string], troop: TroopType | null, score: number | null) => {
    setReservations((rs) =>
      // a dragon can only be in one reserved formation
      rs.some((r) => r.ids.some((id) => ids.includes(id)))
        ? rs
        : [...rs, { key: `${Date.now().toString(36)}-${ids.join("")}`.slice(0, 40), ids, troop, score, reservedAt: Date.now() }]
    );
  }, []);
  const release = React.useCallback((key: string) => setReservations((rs) => rs.filter((r) => r.key !== key)), []);
  const clearAll = React.useCallback(() => setReservations([]), []);
  return { reservations, reservedIds, reserve, release, clearAll };
}
