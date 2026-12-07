import * as React from "react";
import { norm, startOf, type BattleMeta, type BattleRecord, type Modifier, type Side } from "./scan";

// Shared helpers for the Battles page: token, media query, Preparations
// grouping, round maths, guesses, and the overview's input hash.

export const other = (s: Side): Side => (s === "blue" ? "red" : "blue");

// ---------- access token (BATTLE_READER_TOKEN), remembered per browser
const TOKEN_KEY = "dragonfire.battleReaderToken";
export function useBattleToken() {
  const [token, setTokenState] = React.useState(() => {
    try {
      return localStorage.getItem(TOKEN_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const setToken = (t: string) => {
    setTokenState(t);
    try {
      localStorage.setItem(TOKEN_KEY, t);
    } catch {
      /* remembered for this visit only */
    }
  };
  return { token, setToken };
}

export function useMedia(q: string) {
  const [m, setM] = React.useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  React.useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [q]);
  return m;
}

// ---------- the player's in-game name, to guess which side they were on
const HANDLE_KEY = "dragonfire.battleHandle";
const bare = (s: string | null | undefined) => (s ?? "").replace(/\[[^\]]*\]/g, "").trim().toLowerCase();
export function rememberHandle(commander: string | null) {
  try {
    if (commander) localStorage.setItem(HANDLE_KEY, bare(commander));
  } catch {
    /* ignore */
  }
}
export function guessSide(rec: BattleRecord): Side | null {
  let h = "";
  try {
    h = localStorage.getItem(HANDLE_KEY) ?? "";
  } catch {
    /* ignore */
  }
  if (!h) return null;
  if (bare(rec.commanders.blue) === h) return "blue";
  if (bare(rec.commanders.red) === h) return "red";
  return null;
}
/** "Defeat!" / "Victory" in the leftover text is from the viewer's side. */
export function guessResult(rec: BattleRecord): "win" | "loss" | null {
  const t = rec.other.join(" ").toLowerCase();
  if (/\bdefeat/.test(t)) return "loss";
  if (/\bvictor/.test(t)) return "win";
  return null;
}

// ---------- Preparations
export type Family = "All breeds" | "Breed" | "Rarity" | "Troops" | "Siege" | "Non-player & seats" | "Other";
export const FAMILY_ORDER: Family[] = ["All breeds", "Breed", "Rarity", "Troops", "Other", "Non-player & seats", "Siege"];
export const PVP_HIDDEN: Family[] = ["Siege", "Non-player & seats"];

export function familyOf(label: string): Family {
  if (/^all breeds/i.test(label)) return "All breeds";
  if (/^siege/i.test(label)) return "Siege";
  if (/non-player|seat of power/i.test(label)) return "Non-player & seats";
  if (/dragons:\s*all stats/i.test(label)) return "Rarity";
  if (/^(cavalry|shieldbearers|archers|spearmen)/i.test(label)) return "Troops";
  if (/^(champion|hunter|sentinel|warrior)/i.test(label)) return "Breed";
  return "Other";
}

export interface PrepRow {
  key: string;
  label: string;
  description: string;
  family: Family;
  incoming: boolean;
  mine: Modifier | null;
  theirs: Modifier | null;
  /** + = the player's edge, in "good for that side" terms; null when a side has no value. */
  gap: number | null;
  relevant: boolean;
}

/** Signed so that bigger is better for the side holding it (an Incoming Damage cut counts as a plus). */
function goodness(m: Modifier | null, incoming: boolean): number | null {
  if (!m || m.value == null) return null;
  const signed = m.arrow === "down" ? -m.value : m.value;
  return incoming ? -signed : signed;
}

/** One row per label, both sides side by side. `terms` are words that make a line relevant (fielded breeds, rarities, troops). */
export function prepRows(rec: BattleRecord, mySide: Side, terms: string[]): PrepRow[] {
  const map = new Map<string, PrepRow>();
  const t = terms.map((x) => x.toLowerCase());
  for (const m of rec.modifiers) {
    const key = norm(m.label);
    let r = map.get(key);
    if (!r) {
      const incoming = /incoming/i.test(m.label);
      const fam = familyOf(m.label);
      const lower = m.label.toLowerCase();
      r = {
        key,
        label: m.label,
        description: m.description,
        family: fam,
        incoming,
        mine: null,
        theirs: null,
        gap: null,
        relevant: fam === "All breeds" || t.some((w) => lower.includes(w)),
      };
      map.set(key, r);
    }
    if (m.side === mySide) r.mine ??= m;
    else r.theirs ??= m;
  }
  for (const r of map.values()) {
    const a = goodness(r.mine, r.incoming), b = goodness(r.theirs, r.incoming);
    r.gap = a != null && b != null ? +(a - b).toFixed(3) : null;
  }
  return [...map.values()];
}

export const prepAnchor = (label: string) => `prep-${norm(label).replace(/[^a-z0-9]+/g, "-")}`;

// ---------- rounds
export interface RoundRow {
  round: number;
  mineLeft: number | null;
  theirsLeft: number | null;
  mineLost: number | null;
  theirsLost: number | null;
  mineMarkers: number | null;
  theirsMarkers: number | null;
  /** Dragons that fell this round, per side (names when the report text says). */
  mineFell: string[];
  theirsFell: string[];
}

export function roundRows(rec: BattleRecord, mySide: Side): RoundRow[] {
  const them = other(mySide);
  const start = { [mySide]: startOf(rec, mySide), [them]: startOf(rec, them) } as Record<Side, ReturnType<typeof startOf>>;
  // "Round 5: Vhagar" lines name a fallen dragon; which side isn't stated.
  const named = new Map<number, string[]>();
  for (const o of rec.other) {
    const m = o.match(/^Round\s+(\d+)\s*:\s*(.+)$/i);
    if (m) named.set(Number(m[1]), [...(named.get(Number(m[1])) ?? []), m[2].trim()]);
  }
  const sideNames = (s: Side) => new Set(rec.dragons.filter((d) => d.side === s).map((d) => d.name));
  const names = { blue: sideNames("blue"), red: sideNames("red") };
  return rec.rounds.map((r, i) => {
    const prev = (s: Side) => (i ? rec.rounds[i - 1][s] : null);
    const lost = (s: Side) => {
      const p = i ? prev(s)!.troops : (start[s]?.troops ?? r[s].max);
      return p != null && r[s].troops != null ? p - r[s].troops! : null;
    };
    const fell = (s: Side) => {
      const before = i ? prev(s)!.dragonMarkers : 3;
      const now = r[s].dragonMarkers;
      const n = before != null && now != null ? Math.max(0, before - now) : 0;
      if (!n) return [];
      const cands = (named.get(r.round) ?? []).filter((x) => names[s].has(x));
      return cands.length ? cands.slice(0, n) : Array(n).fill("A dragon");
    };
    return {
      round: r.round,
      mineLeft: r[mySide].troops,
      theirsLeft: r[them].troops,
      mineLost: lost(mySide),
      theirsLost: lost(them),
      mineMarkers: r[mySide].dragonMarkers,
      theirsMarkers: r[them].dragonMarkers,
      mineFell: fell(mySide),
      theirsFell: fell(them),
    };
  });
}

// ---------- overview input hash: changes when the record or tags change
export function inputHash(rec: BattleRecord, meta: BattleMeta): string {
  const s = JSON.stringify({ rec: { ...rec }, meta });
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export const resultLabel = (r: string) => ({ win: "Win", loss: "Loss", draw: "Draw" })[r] ?? "Result ?";
export const kindLabel = (k: string) => ({ pvp: "PvP", pve: "PvE", rally: "Rally", other: "Other" })[k] ?? k;

// ---------- unsaved battle draft
// A read that hasn't been saved yet lives only in page memory; keep a copy in
// this browser so a reload, iOS dropping the tab, or backing out too far
// doesn't lose it (or the overview that cost a call). Frames aren't kept.
const DRAFT_KEY = "dragonfire.battleDraft.v1";
export interface BattleDraft {
  record: BattleRecord;
  meta: BattleMeta;
  source: { video: string | null; frames: number; rotation: string; readAt: string; model?: string } | null;
  overview: unknown;
  at: number;
}
export function loadDraft(): BattleDraft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    const d = raw ? (JSON.parse(raw) as BattleDraft) : null;
    return d && d.record && Array.isArray(d.record.modifiers) ? d : null;
  } catch {
    return null;
  }
}
export function storeDraft(d: BattleDraft | null) {
  try {
    if (d) localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    else localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* storage full or blocked: the draft lives for this visit only */
  }
}
