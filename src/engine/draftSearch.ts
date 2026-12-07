// The squad draft's search, ranked by the same power score the "pick a
// Vanguard" page uses (formation.ts: basePower × (1 + emphasis × (structural +
// habit synergy))). The seatings tried are unchanged — every recommended
// Vanguard × every ordered flank pair, or every seating that includes one
// dragon — so the drafts are effectively "the Vanguard page's best results,
// without picking a Vanguard first".
//
// The four-stat combat rating (sheetRating.ts) is still written up for each
// picked squad, under the squad's power-chosen troop, as a second column. It
// no longer decides the order: it leaves out power (level, habit investment),
// most skill effects (Taunt, Advantage, heals, set-ups) and lineup structure.
import { evaluateFormation, type FormationContext } from "./formation";
import type { LoadoutFor, SkillsByDragon } from "./habitSynergy";
import {
  FORMATION_TROOPS,
  STATS,
  STAT_LABEL,
  rateSheetFormation,
  type FormationTroop,
  type SearchProgress,
  type SheetRating,
} from "./sheetRating";
import type { Dragon, Placement, TroopType } from "../types";

/** The power-score numbers a draft ranks on, kept per picked squad. */
export interface DraftPowerScore {
  score: number;
  rankScore: number;
  basePower: number;
  bonusPct: number;
  structuralPct: number;
  habitPct: number;
  troop: TroopType | null;
}

export interface DraftHit {
  left: Dragon;
  vanguard: Dragon;
  right: Dragon;
  power: DraftPowerScore;
  /** Seated dragons missing one or more ★1 base stats — their combat-stat numbers are understated. */
  incomplete: { name: string; missing: string[] }[];
}

export interface DraftSearch {
  /** Recommended vanguards that were actually seated in the middle. */
  vanguardCount: number;
  /** Other active dragons available for the two flanks. */
  flankCount: number;
  /** Seatings scored (each left/right order counts once). */
  searched: number;
  /** Troops tried for each seating (the power score keeps the best). */
  troopsTried: number;
  /** Synergy emphasis the ranking used (rankScore = basePower × (1 + emphasis × bonus)). */
  emphasis: number;
  /** Best first; disjoint, or different trios around the focus dragon. */
  hits: DraftHit[];
  /** Four-stat combat rating for each hit, under the hit's power-chosen troop. */
  ratings: SheetRating[];
}

type Ctx = { skills: SkillsByDragon; loadout: LoadoutFor };

/** Rank every seating `visit` adds by power rankScore (ties: more synergy, then names). */
function rankByPower(ctx: Ctx, emphasis: number, total: number, onProgress: SearchProgress | undefined, visit: (add: (left: Dragon, vanguard: Dragon, right: Dragon) => void) => void) {
  const fctx: FormationContext = { emphasis, habits: { skills: ctx.skills, loadout: ctx.loadout } };
  const hits: { left: Dragon; vanguard: Dragon; right: Dragon; power: DraftPowerScore }[] = [];
  const every = Math.max(25, Math.round(total / 200));
  visit((left, vanguard, right) => {
    const e = evaluateFormation({ left, vanguard, right }, fctx);
    hits.push({
      left,
      vanguard,
      right,
      power: { score: e.score, rankScore: e.rankScore, basePower: e.basePower, bonusPct: e.bonusPct, structuralPct: e.structuralPct, habitPct: e.habitPct, troop: e.troopType },
    });
    if (onProgress && hits.length % every === 0) onProgress(hits.length, total);
  });
  onProgress?.(hits.length, total);
  return hits.sort(
    (a, b) =>
      b.power.rankScore - a.power.rankScore ||
      b.power.bonusPct - a.power.bonusPct ||
      a.vanguard.name.localeCompare(b.vanguard.name) ||
      a.left.name.localeCompare(b.left.name) ||
      a.right.name.localeCompare(b.right.name),
  );
}

function missingBases(d: Dragon): string[] {
  const base = { strength: d.baseStrength, instinct: d.baseInstinct, intelligence: d.baseIntelligence, initiative: d.baseInitiative };
  return STATS.filter((s) => base[s] == null).map((s) => STAT_LABEL[s]);
}

const isFormationTroop = (t: TroopType | null): t is FormationTroop => t != null && (FORMATION_TROOPS as readonly string[]).includes(t);

function finish(pool: Dragon[], ctx: Ctx, emphasis: number, vanguardCount: number, searched: number, picked: ReturnType<typeof rankByPower>): DraftSearch {
  const ratings: SheetRating[] = [];
  const hits: DraftHit[] = picked.map((h) => {
    const p: Placement = { left: h.left, vanguard: h.vanguard, right: h.right };
    // All four troops on the combat stats, for the comparison list; then the
    // writeup under the troop the power score actually fields.
    const preview = rateSheetFormation(p, ctx, pool, { scoresOnly: true });
    const troop = isFormationTroop(h.power.troop) ? h.power.troop : preview.troop.troop;
    ratings.push(rateSheetFormation(p, ctx, pool, { troopType: troop, comparison: preview.troop.options }));
    const incomplete = [h.left, h.vanguard, h.right]
      .map((d) => ({ name: d.name, missing: missingBases(d) }))
      .filter((x) => x.missing.length > 0);
    return { ...h, incomplete };
  });
  return { vanguardCount, flankCount: Math.max(0, pool.length - 1), searched, troopsTried: FORMATION_TROOPS.length, emphasis, hits, ratings };
}

/** Best `take` squads with no dragon shared, ranked by power score. Same seatings as disjointFormationCount(). */
export function searchDisjointFormations(
  pool: Dragon[],
  isRecommendedVanguard: (d: Dragon) => boolean,
  ctx: Ctx,
  emphasis: number,
  take = 5,
  onProgress?: SearchProgress,
): DraftSearch {
  const vanguards = pool.filter(isRecommendedVanguard);
  const n = pool.length;
  const total = n >= 3 ? vanguards.length * (n - 1) * (n - 2) : 0;
  const ranked = rankByPower(ctx, emphasis, total, onProgress, (add) => {
    for (const vanguard of vanguards) {
      const flanks = pool.filter((d) => d.id !== vanguard.id);
      for (const left of flanks) for (const right of flanks) if (left !== right) add(left, vanguard, right);
    }
  });
  const used = new Set<string>();
  const picked: typeof ranked = [];
  for (const hit of ranked) {
    const ids = [hit.left.id, hit.vanguard.id, hit.right.id];
    if (ids.some((id) => used.has(id))) continue;
    picked.push(hit);
    for (const id of ids) used.add(id);
    if (picked.length === take) break;
  }
  return finish(pool, ctx, emphasis, vanguards.length, ranked.length, picked);
}

/**
 * Best `take` different trios that include `focus`, ranked by power score.
 * The focus dragon is tried in every seat: in the Vanguard whatever its role
 * (you asked to build around it), and on either flank beside any recommended
 * Vanguard — so a healer like Velar can sit on a flank behind a stronger
 * tank. Each trio keeps only its best seating. Same seatings as formationsWithCount().
 */
export function searchFormationsWith(
  pool: Dragon[],
  isRecommendedVanguard: (d: Dragon) => boolean,
  ctx: Ctx,
  focus: Dragon,
  emphasis: number,
  take = 5,
  onProgress?: SearchProgress,
): DraftSearch {
  const others = pool.filter((d) => d.id !== focus.id);
  const vanguards = others.filter(isRecommendedVanguard);
  const n = others.length;
  const total = n * (n - 1) + vanguards.length * 2 * (n - 1);
  const ranked = rankByPower(ctx, emphasis, total, onProgress, (add) => {
    for (const left of others) for (const right of others) if (left !== right) add(left, focus, right);
    for (const vanguard of vanguards)
      for (const other of others) {
        if (other === vanguard) continue;
        add(focus, vanguard, other);
        add(other, vanguard, focus);
      }
  });
  const seen = new Set<string>();
  const picked: typeof ranked = [];
  for (const hit of ranked) {
    const trio = [hit.left.id, hit.vanguard.id, hit.right.id].sort().join();
    if (seen.has(trio)) continue;
    seen.add(trio);
    picked.push(hit);
    if (picked.length === take) break;
  }
  return finish(pool, ctx, emphasis, vanguards.length + 1, ranked.length, picked);
}
