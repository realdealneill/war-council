// Re-run: bundle with esbuild for node (see analysis/README.md); paths assume the device sandbox layout.
import { readFileSync, writeFileSync } from "node:fs";
const P = `${process.env.HOME}/mnt/dragonfire-formations`;
import { searchDisjointFormations, searchFormationsWith } from "../../mnt/dragonfire-formations/src/engine/draftSearch";
import { searchDisjointSheetFormations, isRecommendedVanguard } from "../../mnt/dragonfire-formations/src/engine/sheetRating";
import { evaluateFormation } from "../../mnt/dragonfire-formations/src/engine/formation";
import { loadoutFromStars } from "../../mnt/dragonfire-formations/src/engine/habitSynergy";
import { confirmedPower } from "../../mnt/dragonfire-formations/src/engine/power";

const ov = JSON.parse(readFileSync(`${P}/analysis/roster-2026-11-16.overrides.json`, "utf8")).overrides;
const lines = readFileSync(`${P}/analysis/catalog-dev-2026-11-16.tsv`, "utf8").trim().split("\n").slice(1);
const DEF: any = { legendary: 3, epic: 3, rare: 2 };
const aff = (c: string) => (c === "+" ? "+" : c === "-" ? "-" : 0);
const skills: any = {};
for (const l of readFileSync(`${process.env.HOME}/dfx/habitCapabilities.jsonl`, "utf8").trim().split("\n")) { const s = JSON.parse(l); (skills[s.dragonId] ??= []).push(s); }
const assumed = loadoutFromStars(5);
const pool: any[] = lines.map((l) => {
  const [id, name, rarity, breed, role, damageType, s, i, n, ini, cav, sh, ar, sp, si] = l.split("\t");
  const o = ov[id] ?? {};
  const d: any = { id, name, rarity, breed, role, damageType, baseStrength: +s, baseInstinct: +i, baseIntelligence: +n, baseInitiative: +ini,
    affinity: { cavalry: aff(cav), shieldbearers: aff(sh), archers: aff(ar), spearmen: aff(sp), siege: aff(si) },
    starRank: o.starRank ?? DEF[rarity], reignLevel: 50, active: true, troopCapacity: 0, tags: [], habitLevels: o.habitLevels };
  return d;
});
const loadout = (d: any) => d.habitLevels ?? assumed(d);
for (const d of pool) d.power = confirmedPower(d, loadout(d)) ?? 0;
const ctx = { skills, loadout };
const out: string[] = [];
const log = (s = "") => { out.push(s); console.log(s); };
const k = (n: number) => (n / 1000).toFixed(1) + "k";
const pct = (x: number) => (x * 100).toFixed(1) + "%";

log("## Roster (all 36 treated as active), power from the confirmed tables at level 50");
log("| Dragon | Rarity | Role | ★ | Habits | Power |\n|---|---|---|---|---|---|");
for (const d of [...pool].sort((a, b) => b.power - a.power)) log(`| ${d.name} | ${d.rarity} | ${d.role} | ${d.starRank} | ${loadout(d).map((x: any) => x ?? "–").join(" ")} | ${k(d.power)} |`);

const P1 = searchDisjointFormations(pool, isRecommendedVanguard, ctx, 1, 5);
log("\n## Power model — top 5 disjoint (emphasis 1)");
P1.hits.forEach((h, i) => log(`${i + 1}. ${h.left.name} · ${h.vanguard.name} · ${h.right.name} — ${k(h.power.score)} (base ${k(h.power.basePower)}, structural ${pct(h.power.structuralPct)}, habits ${pct(h.power.habitPct)}, ${h.power.troop})`));
const S1 = searchDisjointSheetFormations(pool, isRecommendedVanguard, ctx, 5);
log("\n## Combat-stat model — top 5 disjoint");
S1.hits.forEach((h, i) => log(`${i + 1}. ${h.left.name} · ${h.vanguard.name} · ${h.right.name} — ${h.full.toFixed(0)} (${S1.ratings[i].troop.troop})`));

log("\n## Best formation that includes each dragon (power model) vs #1");
const best = P1.hits[0].power.score;
log("| Dragon | Rarity | Role | Best formation with it | Score | vs #1 | of which base | bonus |\n|---|---|---|---|---|---|---|---|");
const rows: any[] = [];
for (const d of pool) {
  const w = searchFormationsWith(pool, isRecommendedVanguard, ctx, d, 1, 1);
  const h = w.hits[0]; if (!h) continue;
  rows.push({ d, h });
}
rows.sort((a, b) => b.h.power.score - a.h.power.score);
for (const { d, h } of rows) log(`| ${d.name} | ${d.rarity} | ${d.role} | ${h.left.name} · ${h.vanguard.name} · ${h.right.name} | ${k(h.power.score)} | ${pct(h.power.score / best - 1)} | ${k(h.power.basePower)} | ${pct(h.power.bonusPct)} |`);

log("\n## Sentinel / healer contribution: habit value a dragon SENDS to teammates, in its best formation");
for (const { d, h } of rows.filter((r) => r.d.breed === "sentinel" || r.d.role === "healer")) {
  const e = evaluateFormation({ left: h.left, vanguard: h.vanguard, right: h.right }, { emphasis: 1, habits: ctx });
  const mine = e.habitLinks.filter((l) => l.source.name === d.name);
  const sent = mine.reduce((a, l) => a + l.pct, 0);
  const heal = mine.filter((l) => l.effects.some((x) => /Recovery|Heal/i.test(x))).reduce((a, l) => a + l.pct, 0);
  log(`- ${d.name} (${d.rarity} ★${d.starRank}): sends ${pct(sent)} of the trio's base power; recovery/heal links ${pct(heal)}; own power ${k(d.power)} = ${pct(d.power / e.basePower)} of the trio`);
}
writeFileSync(`${P}/analysis/baseline-2026-11-16.md`, "# Baseline — current models on Neill's roster (2026-11-16)\n\nHabit clauses: seed from scripts/habit-clauses/draft.mjs (Convex not reachable from the analysis sandbox — Habit Builder edits, if any, are not included).\n\n" + out.join("\n") + "\n");
