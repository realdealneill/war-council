import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import newSkills from "./seedData/newHabitCapabilities.json";
import skillUpdates from "./seedData/habitUpdates.json";
import { clause, habitCapabilityFields } from "./schema";

const habitCapabilityDoc = v.object({ ...habitCapabilityFields, _id: v.id("habitCapabilities"), _creationTime: v.number() });

// A dragon's Command (habitSlot 0) and Habits (1-5).
export const listForDragon = query({
  args: { dragonId: v.id("dragons") },
  returns: v.array(habitCapabilityDoc),
  handler: async (ctx, { dragonId }) =>
    ctx.db
      .query("habitCapabilities")
      .withIndex("by_dragon_habit", (q) => q.eq("dragonId", dragonId))
      .collect(),
});

// Every dragon's Commands + Habits at once, keyed by dragon name, for the
// formation engine (src/engine/habitSynergy.ts). Bounded like dragons.list:
// ~36 dragons × 6 skills, never user-generated.
export const listAll = query({
  args: {},
  returns: v.array(
    v.object({ dragonName: v.string(), habitSlot: v.number(), isCommandHabit: v.boolean(), clauses: v.array(clause) })
  ),
  handler: async (ctx) => {
    const dragons = await ctx.db.query("dragons").take(200);
    const names = new Map(dragons.map((d) => [d._id, d.name]));
    const skills = await ctx.db.query("habitCapabilities").take(2000);
    return skills.flatMap((s) => {
      const dragonName = names.get(s.dragonId);
      return dragonName ? [{ dragonName, habitSlot: s.habitSlot, isCommandHabit: s.isCommandHabit, clauses: s.clauses }] : [];
    });
  },
});

// Replaces one skill's whole clause list (the builder edits the list client-side).
export const save = mutation({
  args: {
    dragonId: v.id("dragons"),
    habitSlot: v.number(),
    isCommandHabit: v.optional(v.boolean()),
    clauses: v.optional(v.array(clause)),
  },
  returns: v.null(),
  handler: async (ctx, { dragonId, habitSlot, ...patch }) => {
    const existing = await ctx.db
      .query("habitCapabilities")
      .withIndex("by_dragon_habit", (q) => q.eq("dragonId", dragonId).eq("habitSlot", habitSlot))
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, patch);
    } else {
      await ctx.db.insert("habitCapabilities", {
        dragonId,
        habitSlot,
        isCommandHabit: patch.isCommandHabit ?? false,
        clauses: patch.clauses ?? [],
      });
    }
    return null;
  },
});

// Adds the Command/Habit clauses for newly released dragons from
// convex/seedData/newHabitCapabilities.json (built and number-checked by
// scripts/habit-clauses/build.mjs). Only fills skills that have no row yet,
// so Habit Builder edits are never overwritten. Run after dragons:seedMissing:
//   npx convex run habitCapabilities:seedNew
export const seedNew = internalMutation({
  args: {},
  returns: v.object({ added: v.array(v.string()), missingDragons: v.array(v.string()) }),
  handler: async (ctx) => {
    const added: string[] = [];
    const missing = new Set<string>();
    for (const s of newSkills as Array<{ dragonName: string; habitSlot: number; isCommandHabit: boolean; clauses: unknown[] }>) {
      const dragon = await ctx.db.query("dragons").withIndex("by_name", (q) => q.eq("name", s.dragonName)).first();
      if (!dragon) {
        missing.add(s.dragonName);
        continue;
      }
      const existing = await ctx.db
        .query("habitCapabilities")
        .withIndex("by_dragon_habit", (q) => q.eq("dragonId", dragon._id).eq("habitSlot", s.habitSlot))
        .first();
      if (existing) continue;
      await ctx.db.insert("habitCapabilities", {
        dragonId: dragon._id,
        habitSlot: s.habitSlot,
        isCommandHabit: s.isCommandHabit,
        clauses: s.clauses as never,
      });
      added.push(`${s.dragonName} ${s.habitSlot ? `H${s.habitSlot}` : "Command"}`);
    }
    return { added, missingDragons: [...missing] };
  },
});

// Corrections to dragons that already have clauses: REPLACES each listed
// skill's clauses with the ones in convex/seedData/habitUpdates.json (built and
// number-checked by scripts/habit-clauses/build.mjs). Overwrites any Habit
// Builder edits to those exact skills, so run it once per batch of updates:
//   npx convex run habitCapabilities:applyUpdates
export const applyUpdates = internalMutation({
  args: {},
  returns: v.array(v.string()),
  handler: async (ctx) => {
    const done: string[] = [];
    for (const s of skillUpdates as Array<{ dragonName: string; habitSlot: number; isCommandHabit: boolean; clauses: unknown[]; why?: string }>) {
      const dragon = await ctx.db.query("dragons").withIndex("by_name", (q) => q.eq("name", s.dragonName)).first();
      if (!dragon) {
        done.push(`${s.dragonName}: not in the catalog, skipped`);
        continue;
      }
      const label = `${s.dragonName} ${s.habitSlot ? `H${s.habitSlot}` : "Command"}`;
      const existing = await ctx.db
        .query("habitCapabilities")
        .withIndex("by_dragon_habit", (q) => q.eq("dragonId", dragon._id).eq("habitSlot", s.habitSlot))
        .first();
      const row = { isCommandHabit: s.isCommandHabit, clauses: s.clauses as never };
      if (existing) await ctx.db.patch(existing._id, row);
      else await ctx.db.insert("habitCapabilities", { dragonId: dragon._id, habitSlot: s.habitSlot, ...row });
      done.push(`${label}: ${s.why ?? "updated"}`);
    }
    return done;
  },
});
