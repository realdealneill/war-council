import { ConvexError, v } from "convex/values";
import { action, internalMutation, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { battleReportFields } from "./schema";

// Backend for /admin/battle-reports. The browser turns a scroll-through video
// into overlapping frames and sends them here a few at a time; readFrames has
// Claude transcribe them using the deployment's ANTHROPIC_API_KEY, so the key
// never reaches the browser. Everything is guarded by BATTLE_READER_TOKEN
// because the site's public build talks to this same deployment.
//
// One-time setup (run from the project folder):
//   npx convex env set ANTHROPIC_API_KEY <your key>
//   npx convex env set BATTLE_READER_TOKEN <any long random string>
//   npx convex env set ANTHROPIC_MODEL <model id>   (optional; default: newest Sonnet)

// Convex provides process.env; declared here because the app's tsconfig
// (which reaches this file through convex/_generated/api) has no Node types.
declare const process: { env: Record<string, string | undefined> };

function checkToken(token: string) {
  const want = process.env.BATTLE_READER_TOKEN;
  if (!want) throw new ConvexError("BATTLE_READER_TOKEN isn't set on this Convex deployment.");
  if (token !== want) throw new ConvexError("That admin token doesn't match BATTLE_READER_TOKEN.");
}

const PROMPT = `These images are consecutive screenshots of ONE battle report from the mobile game "Game of Thrones: Dragonfire", in recording order. Screens overlap; some lines are cut off at the top or bottom edge.
The recording usually starts on the TROOP FORMATION section, then the player taps PREPARATIONS in the left sidebar (Troop Formation collapses and the view jumps to the start of Preparations) and scrolls down through Preparations and every round. Read each screenshot on its own; don't assume one continuous page.
Transcribe exactly what is visible. Read digits carefully: decimals like 22.965% matter. Skip any line that is cut off at an edge. Never guess or fill in text you can't see.

HEADER (top bar): battle title such as "Attacked Lv. 4 Wood", a location with coordinates, a UTC timestamp.

TROOP FORMATION — read only from screenshots where the left sidebar highlights "Troop Formation" (its circle is lit blue). The blue (left) player and red (right) player names are at the top. Under each name is the side's army bar: troop type, an optional "Advantage (+7% DMG)" / "Disadvantage (-7% DMG)" tag, and "troops / max" — the troops the side STARTED the battle with (can be less than max). Put these in "start". Below are three columns: Left Flank, Vanguard, Right Flank. Each column has two dragon cards: the card on a RED background (upper) belongs to the red side, the card on a BLUE background (lower) to the blue side. For each card read:
- name (big capitals) and level (number on the portrait badge);
- stars: the row of 5 stars under the badge. Count RED stars and YELLOW (gold) stars separately;
- the troop icon next to the name: its troop type (spear = Spearmen, etc.) and whether the icon is GREEN (affinity "+") or RED (affinity "-");
- the bonus line under the card, e.g. "+20% to Dragon Stats".
Ignore the per-dragon troop numbers on these cards.

PREPARATIONS — read only from screenshots where the left sidebar highlights "Preparations". One panel per side (BLUE and RED, each headed by a commander or player name in brackets) listing bonus lines "[ Label ] (arrow value%). Description." (arrow green-up or red-down; some lines have no value).

ROUNDS — read wherever a round panel is visible (the sidebar can lag here): each side's troop type, "troops / max troops" for blue (left) and red (right), and the small dragon markers between them (count the red ones and the blue ones).

Reply with ONLY this JSON (use null where not visible, [] for none):
{"header":{"title":string|null,"location":string|null,"timestampUtc":string|null},
 "commanders":{"blue":string|null,"red":string|null},
 "start":{"blue":{"troopType":string|null,"troops":number|null,"max":number|null,"advantage":string|null},"red":{...same}},
 "dragons":[{"side":"blue"|"red","lane":"left"|"vanguard"|"right","name":string,"level":number|null,"redStars":number|null,"yellowStars":number|null,"troopType":string|null,"affinity":"+"|"-"|null,"statBonus":string|null}],
 "modifiers":[{"side":"blue"|"red","label":"text inside the brackets, e.g. Hunter: Damage vs RSS Defenders","value":number|null,"unit":"%"|null,"arrow":"up"|"down"|null,"description":"the sentence after the value"}],
 "rounds":[{"round":number,"blue":{"troopType":string|null,"troops":number|null,"max":number|null,"dragonMarkers":number|null},"red":{"troopType":string|null,"troops":number|null,"max":number|null,"dragonMarkers":number|null}}],
 "formation":[{"side":"blue"|"red","text":"any other Troop Formation text that doesn't fit dragons"}],
 "other":["any other readable text that fits none of the above"]}
Numbers are plain JSON numbers (31546, not "31,546").`;

const API = "https://api.anthropic.com/v1";

function headers(key: string) {
  return { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" };
}

// Resolved once per action instance: ANTHROPIC_MODEL if set, else the newest
// Sonnet the key can use (the models list comes back newest first).
let cachedModel: string | null = null;
async function pickModel(key: string): Promise<string> {
  const fromEnv = process.env.ANTHROPIC_MODEL?.trim();
  if (fromEnv) return fromEnv;
  if (cachedModel) return cachedModel;
  const res = await fetch(`${API}/models?limit=100`, { headers: headers(key) });
  if (!res.ok) throw new ConvexError(`Couldn't list Anthropic models (HTTP ${res.status}). Set ANTHROPIC_MODEL to skip this.`);
  const body = (await res.json()) as { data?: { id: string }[] };
  const id = body.data?.find((m) => m.id.includes("sonnet"))?.id ?? body.data?.[0]?.id;
  if (!id) throw new ConvexError("The Anthropic key can't see any models.");
  cachedModel = id;
  return id;
}

function parseJson(text: string): unknown {
  const t = text.replace(/```(?:json)?/g, "");
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b <= a) throw new ConvexError("Claude's answer had no JSON in it.");
  try {
    return JSON.parse(t.slice(a, b + 1));
  } catch {
    throw new ConvexError("Claude's answer for this part couldn't be parsed. Try again, or leave out blurry frames.");
  }
}

// Reads one batch of frames (base64 JPEG, already upright, in scroll order)
// and returns Claude's partial transcription. The page merges the parts.
export const readFrames = action({
  args: {
    token: v.string(),
    images: v.array(v.string()),
    part: v.number(),
    parts: v.number(),
  },
  returns: v.object({ result: v.any(), model: v.string(), inputTokens: v.number(), outputTokens: v.number() }),
  handler: async (_ctx, { token, images, part, parts }) => {
    checkToken(token);
    if (!images.length || images.length > 8) throw new ConvexError("Send between 1 and 8 frames per part.");
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) throw new ConvexError("ANTHROPIC_API_KEY isn't set on this Convex deployment.");
    const model = await pickModel(key);
    const res = await fetch(`${API}/messages`, {
      method: "POST",
      headers: headers(key),
      body: JSON.stringify({
        model,
        max_tokens: 8000,
        messages: [
          {
            role: "user",
            content: [
              ...images.map((data) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } })),
              { type: "text", text: `${PROMPT}\n\nThis is part ${part} of ${parts} (${images.length} screenshots, in scroll order).` },
            ],
          },
        ],
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      const msg =
        res.status === 401 ? "Anthropic rejected ANTHROPIC_API_KEY (401)."
        : res.status === 429 ? "Anthropic rate limit hit (429). Wait a minute and try again."
        : res.status === 529 ? "Anthropic is overloaded right now (529). Try again shortly."
        : `Anthropic API error ${res.status}: ${detail.slice(0, 300)}`;
      throw new ConvexError(msg);
    }
    const body = (await res.json()) as {
      content?: { type: string; text?: string }[];
      stop_reason?: string;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const text = (body.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
    if (body.stop_reason === "refusal") throw new ConvexError("Claude declined to read these frames.");
    return {
      result: parseJson(text),
      model,
      inputTokens: body.usage?.input_tokens ?? 0,
      outputTokens: body.usage?.output_tokens ?? 0,
    };
  },
});

const reportDoc = v.object({
  ...battleReportFields,
  _id: v.id("battleReports"),
  _creationTime: v.number(),
  sheetUrl: v.union(v.string(), v.null()),
});

// Newest first. Bounded: this is a hand-collected set of battles. Returns
// null for a wrong token rather than throwing, so the page can say so
// instead of crashing (useQuery rethrows query errors while rendering).
export const list = query({
  args: { token: v.string() },
  returns: v.union(v.null(), v.array(reportDoc)),
  handler: async (ctx, { token }) => {
    const want = process.env.BATTLE_READER_TOKEN;
    if (!want || token !== want) return null;
    const rows = await ctx.db.query("battleReports").withIndex("by_savedAt").order("desc").take(500);
    return Promise.all(rows.map(async (r) => ({ ...r, sheetUrl: r.sheet ? await ctx.storage.getUrl(r.sheet) : null })));
  },
});

// Lets the page upload the stacked frame sheet before saving.
export const generateUploadUrl = mutation({
  args: { token: v.string() },
  returns: v.string(),
  handler: async (ctx, { token }) => {
    checkToken(token);
    return ctx.storage.generateUploadUrl();
  },
});

// `shared` is changed only by setShared, so saving edits never un-shares a battle.
const { savedAt: _savedAt, shared: _shared, ...reportInput } = battleReportFields;

// Insert when id is absent, otherwise replace that report.
export const save = mutation({
  args: { token: v.string(), id: v.optional(v.id("battleReports")), report: v.object(reportInput) },
  returns: v.id("battleReports"),
  handler: async (ctx, { token, id, report }) => {
    checkToken(token);
    const doc = { ...report, savedAt: Date.now() };
    if (!id) return ctx.db.insert("battleReports", doc);
    const old = await ctx.db.get(id);
    if (!old) throw new ConvexError("That battle report no longer exists.");
    if (old.shared) Object.assign(doc, { shared: true });
    if (old.sheet && old.sheet !== doc.sheet) await ctx.storage.delete(old.sheet);
    await ctx.db.replace(id, doc);
    return id;
  },
});

export const remove = mutation({
  args: { token: v.string(), id: v.id("battleReports") },
  returns: v.null(),
  handler: async (ctx, { token, id }) => {
    checkToken(token);
    const old = await ctx.db.get(id);
    if (!old) return null;
    if (old.sheet) await ctx.storage.delete(old.sheet);
    await ctx.db.delete(id);
    return null;
  },
});

// ---------------------------------------------------------------- overview

const OVERVIEW_PROMPT = `You are a war-council analyst for the mobile game "Game of Thrones: Dragonfire". Explain ONE battle to the player who fought it, in plain language, from the data below. Each side fields 3 dragons (left flank, vanguard, right flank) and one troop type. Battles run up to 10 rounds.

You get:
- BATTLE: what was read from the in-game battle report — formation (each dragon's stars, level, troop, affinity bonus), each side's starting troops / max, Preparations (percent bonuses per side; "Incoming Damage" lines with arrow "down" are GOOD for that side), troops left after each round, dragon markers (dragons still standing; a drop = a dragon fell), leftover text, and the player's tags and notes. "mySide" says which side is the player.
- DRAGONS: catalog facts for each fielded dragon (rarity, breed, role, damage type, troop affinities) and its Command and Habits as text, at the levels assumed.
- MODEL: the Formation Builder's own scores for both formations under the troop actually fielded (power score, synergy %, warnings, habit-synergy links, combat-stat rating) — or null where a dragon isn't in the catalog. The models assume FULL troops and ignore Preparations.

Rules: use only what's given; say "unknown" rather than guess; name dragons, rounds and Preparations labels exactly as given so the page can link them; numbers as in the data. Be concrete and brief. Treat the player's notes as their observations, weigh them, don't just repeat them.

Answer ONLY by calling the battle_overview tool, once, with no other text. Its input has this shape:
{"verdict":{"winner":"blue"|"red"|"unknown","headline":"one sentence: who won and the main reason"},
 "factors":[{"tag":"Starting troops"|"Troop matchup"|"Troop bonus"|"Preparations edge"|"Synergy"|"Star gap"|"Command or habit"|"Recovery"|"Other","weight":"biggest"|"strong"|"minor","title":"short claim","body":"1-3 sentences with the numbers","evidence":[{"kind":"round"|"prep"|"dragon"|"start","ref":"round number as text | exact Preparations label | dragon name | blue|red","label":"short chip text"}]}],
 "turningPoints":[{"round":number,"label":"e.g. Rounds 1–4 or Round 5","text":"what happened"}],
 "modelCheck":{"predicted":"blue"|"red"|"even"|"unknown","hit":true|false|null,"note":"did the scores predict this, and if not, what the models missed — phrase it as a tuning note"},
 "tryNext":[{"title":"short action","body":"why","builder":{"left":string,"vanguard":string,"right":string}|null}],
 "confidence":{"level":"high"|"medium"|"low","caveats":["what's missing"]}}
3-5 factors, ordered biggest first; 2-4 turning points; 2-4 tryNext items (a builder trio only when you suggest a specific formation, using dragon names from DRAGONS or the player's roster list).`;

// The overview comes back through a tool call (offered, and asked for in the
// prompt), so the API returns it as an already-parsed object that fits this schema; free-text JSON broke on
// long answers (cut off at the token cap, or an unescaped quote in a note).
const str = { type: "string" };
const evidence = {
  type: "object",
  properties: { kind: { type: "string", enum: ["round", "prep", "dragon", "start"] }, ref: str, label: str },
  required: ["kind", "ref", "label"],
};
const OVERVIEW_TOOL = {
  name: "battle_overview",
  description: "Record the structured explanation of this battle.",
  input_schema: {
    type: "object",
    properties: {
      verdict: { type: "object", properties: { winner: { type: "string", enum: ["blue", "red", "unknown"] }, headline: str }, required: ["winner", "headline"] },
      factors: {
        type: "array",
        items: {
          type: "object",
          properties: {
            tag: { type: "string", enum: ["Starting troops", "Troop matchup", "Troop bonus", "Preparations edge", "Synergy", "Star gap", "Command or habit", "Recovery", "Other"] },
            weight: { type: "string", enum: ["biggest", "strong", "minor"] },
            title: str,
            body: str,
            evidence: { type: "array", items: evidence },
          },
          required: ["tag", "weight", "title", "body", "evidence"],
        },
      },
      turningPoints: { type: "array", items: { type: "object", properties: { round: { type: "number" }, label: str, text: str }, required: ["round", "label", "text"] } },
      modelCheck: {
        type: "object",
        properties: { predicted: { type: "string", enum: ["blue", "red", "even", "unknown"] }, hit: { type: ["boolean", "null"] }, note: str },
        required: ["predicted", "hit", "note"],
      },
      tryNext: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: str,
            body: str,
            builder: { type: ["object", "null"], properties: { left: str, vanguard: str, right: str } },
          },
          required: ["title", "body"],
        },
      },
      confidence: { type: "object", properties: { level: { type: "string", enum: ["high", "medium", "low"] }, caveats: { type: "array", items: str } }, required: ["level", "caveats"] },
    },
    required: ["verdict", "factors", "turningPoints", "modelCheck", "tryNext", "confidence"],
  },
};

const overviewDoc = v.object({
  data: v.any(),
  inputHash: v.string(),
  model: v.string(),
  writtenAt: v.number(),
  ms: v.number(),
  inputTokens: v.number(),
  outputTokens: v.number(),
});

// Explains one battle. The page sends the record (saved or not) plus the
// context only it has: catalog facts, Command/Habit text and the builder's
// model scores. When `id` is given the overview is also stored on that report.
export const explain = action({
  args: {
    token: v.string(),
    id: v.optional(v.id("battleReports")),
    record: v.any(),
    context: v.any(),
    inputHash: v.string(),
  },
  returns: overviewDoc,
  handler: async (ctx, { token, id, record, context, inputHash }) => {
    checkToken(token);
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) throw new ConvexError("ANTHROPIC_API_KEY isn't set on this Convex deployment.");
    const model = await pickModel(key);
    const started = Date.now();
    const body = JSON.stringify({ BATTLE: record, ...context });
    if (body.length > 400_000) throw new ConvexError("This battle's data is too large to explain.");
    const res = await fetch(`${API}/messages`, {
      method: "POST",
      headers: headers(key),
      body: JSON.stringify({
        model,
        max_tokens: 8000,
        // Offered, not forced: newer models reject tool_choice "tool"/"any".
        // The prompt asks for the tool; a text-JSON answer still parses below.
        tools: [OVERVIEW_TOOL],
        tool_choice: { type: "auto" },
        messages: [{ role: "user", content: [{ type: "text", text: `${OVERVIEW_PROMPT}\n\nDATA:\n${body}` }] }],
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new ConvexError(
        res.status === 401 ? "Anthropic rejected ANTHROPIC_API_KEY (401)."
        : res.status === 429 ? "The reader is busy (rate limited). Try again in a minute."
        : res.status === 529 ? "Anthropic is overloaded right now. Try again shortly."
        : `Anthropic API error ${res.status}: ${detail.slice(0, 300)}`
      );
    }
    const out = (await res.json()) as {
      content?: { type: string; text?: string; name?: string; input?: unknown }[];
      stop_reason?: string;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    if (out.stop_reason === "refusal") throw new ConvexError("Claude declined to explain this battle.");
    if (out.stop_reason === "max_tokens") {
      console.error("explain: reply cut off at max_tokens", { outputTokens: out.usage?.output_tokens });
      throw new ConvexError("The overview ran too long and was cut off. Try again.");
    }
    const call = (out.content ?? []).find((c) => c.type === "tool_use" && c.name === OVERVIEW_TOOL.name);
    let data: unknown = call?.input;
    if (!data || typeof data !== "object") {
      // Fallback: a model that answered in text instead of the tool.
      const text = (out.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
      try {
        data = parseJson(text);
      } catch {
        console.error("explain: no usable overview in reply", { stop: out.stop_reason, text: text.slice(0, 2000) });
        throw new ConvexError("Claude's overview came back in a shape the page can't read. Try again.");
      }
    }
    const overview = {
      data,
      inputHash,
      model,
      writtenAt: Date.now(),
      ms: Date.now() - started,
      inputTokens: out.usage?.input_tokens ?? 0,
      outputTokens: out.usage?.output_tokens ?? 0,
    };
    if (id) await ctx.runMutation(internal.battleReports.setOverview, { id, overview });
    return overview;
  },
});

export const setOverview = internalMutation({
  args: { id: v.id("battleReports"), overview: overviewDoc },
  returns: v.null(),
  handler: async (ctx, { id, overview }) => {
    if (await ctx.db.get(id)) await ctx.db.patch(id, { overview });
    return null;
  },
});

// ---------------------------------------------------------------- sharing

export const setShared = mutation({
  args: { token: v.string(), id: v.id("battleReports"), shared: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { token, id, shared }) => {
    checkToken(token);
    if (!(await ctx.db.get(id))) throw new ConvexError("That battle report no longer exists.");
    await ctx.db.patch(id, { shared });
    return null;
  },
});

// Public, no token: one battle by id, only if its owner shared it. Takes the
// id as a plain string because it arrives from a URL.
export const getShared = query({
  args: { id: v.string() },
  returns: v.union(v.null(), reportDoc),
  handler: async (ctx, { id }) => {
    const docId = ctx.db.normalizeId("battleReports", id);
    const r = docId ? await ctx.db.get(docId) : null;
    if (!r || !r.shared) return null;
    return { ...r, sheetUrl: r.sheet ? await ctx.storage.getUrl(r.sheet) : null };
  },
});
