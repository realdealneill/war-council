# Design brief: Battle Reports for the Dragonfire Formation Builder

Paste this into Claude Design. Use the **Dragonfire** design system (https://claude.ai/artifact/UXBsbjeLPftrKQVdQAgcWU), the "War Council" dark theme the Formation Builder already uses. Every UI decision is yours: layout, hierarchy, components, copy, states, motion. The data and pipeline below are fixed, because they already work in code. I'll build your design into the existing React 19 + Tailwind v4 + Convex app.

---

## 1. What this feature is

Players of *Game of Thrones: Dragonfire* can't export battle reports. Instead, they screen-record themselves scrolling through a report in the game. This feature turns that video into structured data. It then explains the battle, and it feeds real-world results back into the Formation Builder's scoring models (a power model and a combat-stat model).

**This feature is used on a phone, so design mobile-first.** The player flips between the game client (to record) and the web app (to upload, review and read) on the same iPhone. Desktop should still work well, with a wider review layout, but the phone is the primary device.

Today the feature is a plain admin page (`/admin/battle-reports`). It needs to become a proper feature of the main app, with its own entry point from the app's navigation.

---

## 2. The player's flow, as it works today

1. **Record in the game.** Open a battle report.
   - Start a screen recording on **Troop Formation** (selected in the report's left sidebar), and hold still for a second.
   - Tap **Preparations** in the sidebar. Troop Formation collapses and the view jumps to the start of Preparations.
   - Slowly scroll to the very bottom, through every round, without expanding other sections.
   - Stop recording.
   The game screen is landscape, so phone recordings are portrait and get rotated automatically.
2. **Upload.** Pick the video from Photos or Files. iOS may show its own "Preparing…" step while it converts the video.
3. **Frame picking (in the browser, a few seconds to about a minute).**
   - The page plays through the video, tracks how far the content has scrolled, and keeps one frame every half screen of scrolling, so consecutive frames overlap.
   - It also keeps a frame wherever the screen suddenly changes, such as the tap from Troop Formation to Preparations.
   - Typical result: **12–20 frames**. The player can tap a frame to leave it out, for blurry shots or menus.
   - Settings: rotation (auto, or 90° left / right / none / 180°) and spacing (⅓, ½ or ⅔ of a screen between frames).
4. **Reading (server, about 1 minute per part).**
   - Frames go to Claude in **parts of up to 6**, with each part overlapping the next by one frame. That's usually **3–4 parts, so 2–4 minutes in total**.
   - Results merge in after each part, so the record fills in progressively.
   - The player can **stop after the current part** and keep what's been read so far.
   - Cost is about 8–10¢ per battle. The page reports the tokens used (input + output) and the model that read it.
5. **Review.** Check what was read. The player can also edit the raw JSON for corrections; that's a power-user fallback.
6. **Tag and save.**
   - Battle type (PvP, PvE/NPC, Rally, Other).
   - "I was" Blue or Red.
   - Result for me (Win, Loss, Draw, Not sure).
   - Six lane tags (my left / vanguard / right, enemy left / vanguard / right), auto-filled from the formation read.
   - Free-text notes.
   - Save writes to the database. The stacked frame image is stored alongside the record so it can be re-checked later.
7. **AI overview (new; see section 5).**
8. **Saved battles.**
   - A list, newest first. Open one to review, edit and resave, or delete it.
   - Export the whole set as JSON or as CSVs (formations, preparations, rounds).

An **admin token** gates reading and saving, because the public site talks to the same backend. The player enters it once and the browser remembers it. It needs a home that's easy to find but out of the way.

### Constraints worth designing around

- **Long waits on a phone.** Frame picking can take up to a minute; reading takes 2–4 minutes. iOS may pause a backgrounded tab, so the player has to know to keep the tab open. Show clear progress ("Reading part 2 of 4"), keep partial results visible, and make errors recoverable ("whatever was read is kept; try again").
- **Error states that exist today:**
  - The video can't be opened (HEVC, or a stuck iOS picker). Suggestion shown: Camera → Formats → Most Compatible, or pick from Files.
  - Wrong or missing admin token.
  - Anthropic rate-limited or overloaded.
  - A part couldn't be parsed.
  - Claude declined to read the frames.
- **Partial data is normal.** Any field can be null if it wasn't visible in the video. Older saved records lack some fields: `dragons`, `start`.
- **Thumb reach.** The primary actions (Read, Save) sit in the middle of a long scrolling page on a phone.

---

## 3. Data captured per battle (exact shapes)

```ts
header:     { title, location, timestampUtc }   // "Attacked Lv. 11 Stone", "Antlers (1597, 1176)", "12/7/2026 02:11:37 UTC"
commanders: { blue, red }                       // "RealDealNeill [CHAØS INCARNATE]" — player name + [alliance]

// Troop Formation screen — 6 entries (blue/red × left/vanguard/right)
dragons: [{
  side: "blue"|"red", lane: "left"|"vanguard"|"right",
  name, level,                                  // e.g. "Vhagar", 50
  stars,                                        // 1–10 (yellow stars count 1–5, red stars 6–10; redStars/yellowStars also kept)
  troopType, affinity: "+"|"-"|null,            // green troop icon = likes that troop
  statBonus,                                    // "+20% to Dragon Stats" or "No Bonus"
  stats: { totalKills, endingTroops, commandKills, troopsRecovered, basicAttackKills, basicAttacks } // all null today: placeholders for a per-dragon screen we'll read later; design an empty/"coming" state
}]

// The army bar at the top of Troop Formation: what each side STARTED with
start: { blue: { troopType, troops, max, advantage }, red: {…} }  // 20,018 / 37,435 · "Advantage (+7% DMG)"

// Preparations: ~55–60 lines PER SIDE, mostly the same labels on both sides
modifiers: [{ side, label, value, unit: "%", arrow: "up"|"down", description }]
// label families seen: All Breeds: Strength/Intelligence/Instinct/Initiative · <Breed>: Strength/…/Damage/Incoming Damage
// (Champion, Hunter, Sentinel, Warrior) · <Breed>: Damage / Incoming Damage vs RSS Defenders · <Rarity> Dragons: All Stats
// (Rare, Epic, Legendary) · <Troop>: Damage / Incoming Damage (Cavalry, Shieldbearers, Archers, Spearmen) · Siege: Damage vs
// <Towns/Castles/Strongholds/Tunnels/Docks & Bridges/Ruins/Seats of Power> · Damage / Incoming Damage vs Non-Player Armies ·
// Damage vs Seat of Power. "down" arrows on Incoming Damage are GOOD (less damage taken).

// Round panels: usually 8–10 rounds
rounds: [{ round, blue: { troopType, troops, max, dragonMarkers }, red: {…} }]
// dragonMarkers = dragons still standing on that side (3 → 0); a drop means a dragon fell that round

formation: [{ side, text }]   // leftover formation text
other:     [string]           // leftover text, e.g. "Round 5: Vhagar" (dragon fell), "Defeat! You failed to defeat the enemy army…"
meta:      { kind, mySide, result, myLeft, myVanguard, myRight, enemyLeft, enemyVanguard, enemyRight, notes }
source:    { video, frames, rotation, readAt, model }  + token counts at read time
sheet:     stored frame image (URL)
```

Derived numbers the UI already calculates: troops lost per round per side (round 1 counts from `start`, so an under-stocked army isn't shown as a big round-1 loss), and the blue-minus-red gap for each Preparations line.

### A real example (abridged)

*Attacked Lv. 11 Stone*. The player is blue and **lost**.

- **Blue:** Zivern ★10 / Vhagar ★9 / Daemoros ★10, all on Shieldbearers. Only Vhagar likes Shieldbearers; the other two show "No Bonus". The army started under-stocked at **20,018 / 37,435**, with Advantage +7% damage.
- **Red:** Sheepstealer / Meleys / Vhagar, all ★10, on Archers, all with "+20%". The army started full at 39,750 / 39,750, with Disadvantage −7%.
- **Preparations:** red is ahead on most lines (All Breeds Strength 75 vs 70, Legendary All Stats 25.0 vs 17.1, RSS defender lines 30 vs 10.3).
- **Rounds:** blue goes 17,721 → 0 by round 9 while red ends at 30,927. Blue's dragons fell in rounds 5 (Vhagar), 7 (Daemoros) and 9 (Zivern).

Another saved battle carries the player's own analysis in its notes. The enemy's Sunfyre ★10 punished fire damage with a Command; Rhysarion stretched the fight; two recovery dragons let the enemy heal more than blue dealt in rounds 5 and 8. **That's the level of insight the AI overview should reach on its own.**

---

## 4. What the review should show (design these views)

- **Battle header:** title, location, time, the two commanders, the result, and which side is "you".
- **Formation:** both trios in the in-game lane layout (left / vanguard / right). Show each dragon's stars, level, troop + affinity, and bonus. Show each side's starting troops / max and its Advantage/Disadvantage tag. Use art where the app has it; the app has dragon artwork and avatars.
- **Preparations comparison:** ~60 lines a side is too many for a flat table on a phone. Choose how to organise it, for example:
  - grouped by family;
  - "lines that matter for these dragons" first (their breeds, rarities, troop type);
  - biggest gaps first;
  - siege and NPC lines collapsed, since they're irrelevant in PvP.
  Make the good/bad direction obvious ("Incoming Damage ↓" is good).
- **Rounds:**
  - Troops remaining per side over time, as a share of max, starting from the real starting troops.
  - Losses per round.
  - Dragon-fall moments (dragonMarkers drops, and "Round N: <dragon>" lines).
- **Tags & save, saved list, and exports** as in section 2.
- **Upload pipeline:** drop target / picker, frame strip with include/exclude, read progress by part, stop, and errors.

---

## 5. New: AI battle overview

After a battle is read (and on any saved battle), the player can generate an **overview that explains the battle and its outcome**. It goes through the same backend (a Convex action calling the Anthropic API with the server-held key), takes about 20–40 seconds, and is saved with the record.

**Context we'll send** (all available in the app):

- The battle record above: formation, starting troops, Preparations, rounds, leftover text, the player's tags and notes.
- From the app's catalog, for all six dragons: rarity, breed (champion / hunter / sentinel / warrior), role (tank, physical, tactical, fire, healer, control), damage type, troop affinities, and base stats where known.
- Each dragon's **Command and Habits** as structured clauses (effects, targets, timing by round, values per level) and as readable text.
- **The app's own model output for both formations:** power score, structural synergy, habit-synergy links ("Malachite's H3 boosts Vhagar's recovery in rounds 2, 4, 6"), warnings, and the combat-stat rating.
- Optionally, the player's other saved battles for comparison.

**Output we want** (structured, so you can design it rather than show a wall of text):

- **Verdict:** one line on who won and the main reason.
- **Why:** 3–5 key factors. Each one is tagged (Preparations edge, troop matchup, synergy, star/stat gap, a specific Command or Habit, starting troops) and points at the evidence: specific Preparations lines, rounds, or dragons.
- **Turning points:** round-by-round moments, such as big loss swings, dragons falling, or heals outpacing damage.
- **Model check:** did the app's scores predict this result? Where the model was wrong, say why, because this feeds model tuning.
- **What to try next:** counters or changes, such as a different troop, swapping a dragon, or avoiding fire damage against a particular Command. Where possible, use dragons the player owns.
- **Confidence / caveats:** what's missing (unknown habits, enemy upgrades not shown).

**Design for:**

- a compact summary first, with expandable detail;
- evidence chips that jump to the matching round or Preparations line;
- loading, error and regenerate states;
- a "stale" state when the record or tags change after the overview was made;
- reading comfortably on a phone.

---

## 6. What I need back

- **Mobile screens (375–430 px wide) for the full flow:** entry point, upload, frame picking, reading progress, review (formation / preparations / rounds), tag & save, AI overview, saved battles, and battle detail. Include empty, loading, partial and error states.
- **The same screens at desktop width.** Wider review layouts are fine.
- The components and states, named, so I can map each one to code. Reuse the existing design-system components wherever they fit.
- Any changes to the data or flow you'd recommend for the UX, flagged as suggestions. The pipeline above is fixed unless a change is cheap.
