# Formation model investigation — working log

Goal: line up real-world formations that perform well (PvP first, then NPC
armies) and explain, explicitly and from our data, how to move the models'
rankings closer to them. Suspected blind spots: epics (and some rares) are
underrated, and recovery habits / Sentinels in general are undervalued.

## Data in this folder
| File | What |
|---|---|
| `catalog-dev-2026-11-16.tsv` | The 36-dragon catalog from the dev Convex deployment (ids, rarity, breed, role, damage, ★1 base stats, affinities). Dev is what the live app uses. |
| `roster-2026-11-16.overrides.json` | Neill's roster from localStorage (stars, active, habit levels), keyed by the dev ids. All 36 matched. |
| `baseline-2026-11-16.md` | Both current models run on that roster (all 36 treated as active). |

Habit clauses: the analysis sandbox can't reach Convex, so runs use the seed
clauses built from `scripts/habit-clauses/draft.mjs`. Any Habit Builder edits
made in Convex since the seed are NOT included. Fix: run
`npx convex run habitCapabilities:listAll '{}' > analysis/skills-dev.json`.

## Baseline findings (2026-11-16)
1. **Power doesn't underrate this roster's epics.** At ★9–10, epics sit level
   with ★7–8 legendaries on confirmed power: Rhysarion 78.5k (#2 on the roster),
   Zivern 77.1k, Vaeldra and Tessarion 75.0k. Power-model Squad 2 is all-epic
   (Rhysarion · Tessarion · Vaeldra). Any epic underrating here comes from the
   combat-stat model (★1 bases ~70% of a legendary's) or from kits, not power.
2. **The power model is multiplicative on power.** score = basePower ×
   (1 + bonus), so a 10% power gap costs as much as 10 points of synergy.
   Rares at their default ★2 (21.9k) can never compete. Their real stars aren't
   in the roster yet.
3. **Sentinels send little value.** In each one's best formation, value
   reaching teammates: Malachite 17.0% (4.3% of it recovery), Velar 7.7% (2.4%),
   Syrax 7.3% (2.9%), Sunfyre 2.3% (0%), Starshower 2.3%, rare Sentinels ~1%.
   Healing is priced as one round of mitigation (`healPer100` 0.3,
   `recoveryValue` 0.35 × 0.5), and only the share landing on teammates counts.

## Hypotheses to test against real formations
- **H1 Recovery compounds.** If damage dealt scales with troops left, a heal
  early keeps paying every later round. The model values it once, per round
  it's up. Likely the biggest Sentinel gap.
- **H2 Troop-threshold kits** ("below 75% / 50% troops": most of Sunfyre's
  kit, Vermithor's Vengeful Fury) run on one assumed troop curve
  (95→5%). PvP fights may fall faster or slower than that.
- **H3 PvP-only value is skipped.** Clauses marked `enemyDep` (Seasmoke's
  buff stripping, cleanses) are worth 0. Against players who stack buffs they
  may be decisive.
- **H4 Guessed effect weights** (Advantage 0.2, Taunt 0.3 defense …) and the
  "power multiplies everything" structure are untested against outcomes.
- **H5 Epic kits / stat floors**: the combat-stat model weights raw ★1 bases;
  it may be the source of "purples look weak" in the draft.

## Open data requests
See the chat on 2026-11-16: battle reports, known PvP comps, Rhysarion's and the
rares' real stars/habits, the damage/recovery mechanics, in-game power checks.

## Battle reports (from 2026-12-06)
Battle records come from the **Battle Report Scraper** artifact
(https://claude.ai/artifact/P8BBMhMTvzvC49v2zodVVF). It takes a screen
recording of a battle report, keeps an overlapping frame every half screen of
scroll, has Claude transcribe them, and saves one document per battle in its
`battles` collection (read back with ArtifactData). Schema 1:
`header {title, location, timestampUtc}`, `commanders {blue, red}`,
`modifiers [{side, label, value, unit, arrow, description}]` (Preparations
bonuses from upgrades/heirlooms; these shift base stats and troop damage, so
they're a confound to control for), `rounds [{round, blue/red {troopType,
troops, max, dragonMarkers}}]`, `formation`, `other`, plus the player's tags
`meta {kind, mySide, result, myLeft, myVanguard, myRight, enemyLeft,
enemyVanguard, enemyRight, notes}` and `sheetAsset` (the stitched frames, for
re-checking a read).

### Reading videos with your own API key
The artifact can't send images to Claude in every view. The same pipeline also runs
locally: `python3 scripts/battle-report/read.py analysis/videos/<clip>.mov`
(needs ffmpeg, numpy, Pillow; `--dry-run` picks frames without calling the API).
It reads `ANTHROPIC_API_KEY` from the environment or `.env.local` (gitignored, and not
`VITE_`-prefixed, so Vite never ships it to the browser), uses the newest Sonnet the
key can see unless `--model` is given, and writes `analysis/battles/<clip>.json`
(schema 1) plus `<clip>.frames.jpg`. Videos go in `analysis/videos/` (gitignored).
Records can be copied into the artifact's `battles` collection with ArtifactData,
so tagging stays in one place.

## Battle reports via the site (no Python)

`/admin/battle-reports` does the whole pipeline: the browser picks overlapping frames from a
scroll-through video (same scroll tracking as `scripts/battle-report/read.py`), the Convex action
`battleReports:readFrames` sends them to Claude with the deployment's `ANTHROPIC_API_KEY`, and
reviewed + tagged records are saved in the `battleReports` table (frame sheet in file storage).

One-time setup on the dev deployment:

    npx convex env set ANTHROPIC_API_KEY <key>
    npx convex env set BATTLE_READER_TOKEN <long random string>   # typed into the page once
    npx convex env set ANTHROPIC_MODEL <model id>                 # optional; default newest Sonnet

Then `npx convex dev` (or your CI deploy) to push the schema + functions. `read.py` stays as an
offline fallback.
