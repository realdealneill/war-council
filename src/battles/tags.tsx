import { cx } from "../ui/format";
import { other } from "./lib";
import { LANES, type BattleDragon, type BattleMeta, type Side } from "./scan";
import { Field, Seg, SideDot, inputCls } from "./ui";

// Tag form (design board M5). `guessed` lists fields we filled from the
// video, so the form can say so; editing a field clears its mark.

export type Guess = "mySide" | "result" | "lanes";

const META_LANE = {
  mine: { left: "myLeft", vanguard: "myVanguard", right: "myRight" },
  theirs: { left: "enemyLeft", vanguard: "enemyVanguard", right: "enemyRight" },
} as const;

/** Fill the six lane tags from the formation read, for `meta.mySide`. */
export function lanesFromDragons(meta: BattleMeta, dragons: BattleDragon[], force = false): BattleMeta {
  const out = { ...meta };
  for (const d of dragons) {
    const k = META_LANE[d.side === meta.mySide ? "mine" : "theirs"][d.lane];
    if (force || !out[k]) out[k] = d.name;
  }
  return out;
}

export function TagForm({
  meta,
  setMeta,
  dragons,
  guessed,
  setGuessed,
  dragonNames,
}: {
  meta: BattleMeta;
  setMeta: (m: BattleMeta) => void;
  dragons: BattleDragon[];
  guessed: Set<Guess>;
  setGuessed: (g: Set<Guess>) => void;
  dragonNames: string[];
}) {
  const clear = (g: Guess) => {
    if (!guessed.has(g)) return;
    const n = new Set(guessed);
    n.delete(g);
    setGuessed(n);
  };
  const mark = <span className="text-pos">✓</span>;
  const laneInput = (row: "mine" | "theirs", lane: (typeof LANES)[number], who: string) => {
    const k = META_LANE[row][lane];
    return (
      <label key={k} className="min-w-0">
        <span className="sr-only">{`${who} ${lane}`}</span>
        <input
          className={cx(inputCls, "px-2")}
          list="battle-dragon-names"
          value={meta[k]}
          onChange={(e) => {
            clear("lanes");
            setMeta({ ...meta, [k]: e.target.value });
          }}
        />
      </label>
    );
  };
  const them = other(meta.mySide);
  return (
    <div className="flex flex-col gap-5">
      <datalist id="battle-dragon-names">
        {dragonNames.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <p className="text-[13px] leading-[18px] text-ink-muted">
        Tags feed the scoring models, so they're worth a few seconds. {guessed.size > 0 && <>We pre-filled what the video showed; {mark} marks a guess you can change.</>}
      </p>
      <Field label="Battle type">
        <Seg label="Battle type" value={meta.kind} onChange={(kind) => setMeta({ ...meta, kind })} options={[{ value: "pvp", label: "PvP" }, { value: "pve", label: "PvE / NPC" }, { value: "rally", label: "Rally" }, { value: "other", label: "Other" }]} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="I was" hint={guessed.has("mySide") ? <>{mark} matches your commander name</> : undefined}>
          <Seg
            label="I was"
            value={meta.mySide}
            onChange={(mySide: Side) => {
              clear("mySide");
              const next = { ...meta, mySide };
              setMeta(dragons.length ? lanesFromDragons(next, dragons, true) : next);
            }}
            options={[
              { value: "blue", label: <><SideDot side="blue" />Blue</> },
              { value: "red", label: <><SideDot side="red" />Red</> },
            ]}
          />
        </Field>
        <Field label="Result for me" hint={guessed.has("result") ? <>{mark} from the report's last line</> : undefined}>
          <select
            className={inputCls}
            value={meta.result}
            onChange={(e) => {
              clear("result");
              setMeta({ ...meta, result: e.target.value });
            }}
          >
            <option value="win">Win</option>
            <option value="loss">Loss</option>
            <option value="draw">Draw</option>
            <option value="unknown">Not sure</option>
          </select>
        </Field>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-faint">Lane tags{guessed.has("lanes") ? " · from the formation read" : ""}</legend>
        <div className="grid grid-cols-3 gap-1.5 text-xs text-ink-faint">
          <span>Left</span>
          <span>Vanguard</span>
          <span>Right</span>
        </div>
        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted"><SideDot side={them} /> Enemy</div>
        <div className="grid grid-cols-3 gap-1.5">{LANES.map((l) => laneInput("theirs", l, "Enemy"))}</div>
        <div className="mt-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted"><SideDot side={meta.mySide} /> You</div>
        <div className="grid grid-cols-3 gap-1.5">{LANES.map((l) => laneInput("mine", l, "My"))}</div>
        {dragons.length > 0 && (
          <button className="self-start text-[13px] text-ink underline" onClick={() => setMeta(lanesFromDragons(meta, dragons, true))}>
            Refill lanes from the formation
          </button>
        )}
      </fieldset>
      <Field label="Notes" hint="Notes go to the AI overview too.">
        <textarea
          rows={4}
          value={meta.notes}
          onChange={(e) => setMeta({ ...meta, notes: e.target.value })}
          placeholder="What did you notice? e.g. their Sunfyre's Command punished fire damage."
          className={cx(inputCls, "h-auto py-2.5 leading-5")}
        />
      </Field>
    </div>
  );
}
