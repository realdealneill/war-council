import { evaluateFormation } from "../engine/formation";
import { loadoutFromStars, type LoadoutFor, type SkillsByDragon } from "../engine/habitSynergy";
import { confirmedPower } from "../engine/power";
import { FORMATION_TROOPS, rateSheetFormation, type FormationTroop } from "../engine/sheetRating";
import type { RosterOverride } from "../hooks/useSavedRoster";
import type { Dragon } from "../types";
import { skillSummaries } from "../ui/adapt";
import { startOf, type BattleMeta, type BattleRecord, type Lane, type Side } from "./scan";

// The overview: its shape as convex/battleReports.ts:explain asks Claude for
// it, and the context the page sends along — what only the app knows about
// the six dragons (catalog facts, Command/Habit text) and the builder's own
// scores for both formations under the troop actually fielded.

export interface Evidence {
  kind: "round" | "prep" | "dragon" | "start";
  ref: string;
  label: string;
}
export interface OverviewData {
  verdict?: { winner?: Side | "unknown"; headline?: string };
  factors?: { tag?: string; weight?: string; title?: string; body?: string; evidence?: Evidence[] }[];
  turningPoints?: { round?: number; label?: string; text?: string }[];
  modelCheck?: { predicted?: string; hit?: boolean | null; note?: string };
  tryNext?: { title?: string; body?: string; builder?: { left: string; vanguard: string; right: string } | null }[];
  confidence?: { level?: string; caveats?: string[] };
}
export interface Overview {
  data: OverviewData;
  inputHash: string;
  model: string;
  writtenAt: number;
  ms: number;
  inputTokens: number;
  outputTokens: number;
}

export interface SideModel {
  troop: string;
  powerScore: number;
  basePower: number;
  synergyPct: number;
  structuralPct: number;
  habitPct: number;
  combatRating: number | null;
  warnings: string[];
  habitLinks: string[];
}

const LANES: Lane[] = ["left", "vanguard", "right"];
const asTroop = (t: string | null | undefined): FormationTroop | null => {
  const k = (t ?? "").toLowerCase();
  return (FORMATION_TROOPS as readonly string[]).includes(k) ? (k as FormationTroop) : null;
};

export interface ContextInput {
  record: BattleRecord;
  meta: BattleMeta;
  catalog: Dragon[];
  skills: SkillsByDragon | undefined;
  overrides: Record<string, RosterOverride>;
  /** The player's active roster, for "what to try next". */
  roster: Dragon[];
}

/** Engine copy of a fielded dragon at the stars/level the report shows; null if it isn't in the catalog. */
function fielded(catalog: Dragon[], name: string, stars: number | null, level: number | null): Dragon | null {
  const c = catalog.find((d) => d.name.toLowerCase() === name.toLowerCase());
  return c ? { ...c, starRank: stars ?? c.starRank, reignLevel: level ?? 50 } : null;
}

export function buildContext({ record, meta, catalog, skills, overrides, roster }: ContextInput) {
  const assumed = loadoutFromStars(5);
  // The player's own dragons use their roster habit levels; the enemy's are assumed from stars at level 5.
  const loadoutFor = (side: Side): LoadoutFor => (d) => (side === meta.mySide ? (overrides[d.id]?.habitLevels ?? assumed(d)) : assumed(d));

  const dragons = record.dragons.map((r) => {
    const d = fielded(catalog, r.name, r.stars, r.level);
    if (!d) return { side: r.side, lane: r.lane, name: r.name, inCatalog: false };
    const levels = loadoutFor(r.side)(d);
    const byLevel = new Map<number, ReturnType<typeof skillSummaries>>();
    const at = (l: number) => byLevel.get(l) ?? (byLevel.set(l, skillSummaries(d.name, skills, l)), byLevel.get(l)!);
    const skillsText = [0, 1, 2, 3, 4, 5].map((slot) => {
      const lvl = slot === 0 ? 5 : levels[slot - 1];
      const s = at(lvl ?? 5).find((x) => x.habitSlot === slot);
      return {
        skill: slot === 0 ? "Command" : `Habit ${slot}`,
        level: slot === 0 ? null : lvl,
        unlocked: slot === 0 || lvl != null,
        text: s?.shortText ?? "",
        clauses: s?.clauses ?? [],
      };
    });
    return {
      side: r.side,
      lane: r.lane,
      name: d.name,
      stars: r.stars,
      level: r.level,
      rarity: d.rarity,
      breed: d.breed,
      role: d.role,
      damageType: d.damageType,
      troopAffinity: d.affinity,
      habitsAssumed: r.side === meta.mySide ? (overrides[d.id]?.habitLevels ? "from the player's roster" : "assumed from stars, level 5") : "assumed from stars, level 5",
      skills: skillsText.filter((s) => s.unlocked),
    };
  });

  const model = { blue: sideModel("blue"), red: sideModel("red") };
  function sideModel(side: Side): SideModel | null {
    const seat = (lane: Lane) => {
      const r = record.dragons.find((x) => x.side === side && x.lane === lane);
      return r ? fielded(catalog, r.name, r.stars, r.level) : null;
    };
    const [left, vanguard, right] = LANES.map(seat);
    if (!left || !vanguard || !right || !skills) return null;
    const troop = asTroop(startOf(record, side)?.troopType ?? record.dragons.find((x) => x.side === side)?.troopType);
    const loadout = loadoutFor(side);
    for (const d of [left, vanguard, right]) d.power = confirmedPower(d, loadout(d)) ?? 0;
    try {
      const e = evaluateFormation({ left, vanguard, right }, { emphasis: 1, habits: { skills, loadout }, ...(troop && { troop }) });
      let combat: number | null = null;
      try {
        combat = rateSheetFormation({ left, vanguard, right }, { skills, loadout }, catalog, { scoresOnly: true, ...(troop && { troopType: troop }) }).fullScore;
      } catch {
        combat = null;
      }
      return {
        troop: e.troopType ?? troop ?? "unknown",
        powerScore: Math.round(e.score),
        basePower: Math.round(e.basePower),
        synergyPct: +(e.bonusPct * 100).toFixed(1),
        structuralPct: +(e.structuralPct * 100).toFixed(1),
        habitPct: +(e.habitPct * 100).toFixed(1),
        // 0 means the base stats it needs aren't entered yet, not a real score
        combatRating: combat ? +combat.toFixed(1) : null,
        warnings: e.warnings,
        habitLinks: e.habitLinks
          .slice()
          .sort((a, b) => b.pct - a.pct)
          .slice(0, 8)
          .map((l) => `${l.source.name} ${l.slot ? `Habit ${l.slot}` : "Command"}${l.recipients.length ? ` → ${l.recipients.join(", ")}` : ""}: ${l.effects.join("; ")} (+${(l.pct * 100).toFixed(1)}%)`),
      };
    } catch {
      return null;
    }
  }

  return {
    context: {
      DRAGONS: dragons,
      MODEL: { note: "Builder scores at full troops, emphasis 1, under the fielded troop. Preparations are not modeled.", ...model },
      ROSTER: roster.slice(0, 40).map((d) => `${d.name} ★${d.starRank}`),
    },
    model,
  };
}
