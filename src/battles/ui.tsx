import * as React from "react";
import type { Side } from "./scan";
import { cx } from "../ui/format";

// Small shared pieces for the Battles screens (Dragonfire War Council tokens).

export function Lbl({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cx("font-display text-[12px] font-semibold uppercase leading-4 tracking-[0.1em] text-ink", className)}>{children}</div>;
}

export function Card({ children, className, ...rest }: React.HTMLAttributes<HTMLElement>) {
  return (
    <section {...rest} className={cx("rounded-xl border border-line bg-surface", className)}>
      {children}
    </section>
  );
}

/** Blue = round dot, red = square dot, so sides differ by shape too. */
export function SideDot({ side, className }: { side: Side; className?: string }) {
  return <span aria-hidden="true" className={cx("inline-block size-2 shrink-0", side === "blue" ? "rounded-full bg-side-blue" : "rounded-[2px] bg-side-red", className)} />;
}

export function ResultBadge({ result, className }: { result: string; className?: string }) {
  const r = { win: ["Win", "bg-pos/15 text-pos"], loss: ["Loss", "bg-neg/15 text-neg"], draw: ["Draw", "bg-surface-hover text-ink-muted"] }[result] ?? ["Result ?", "bg-surface-hover text-ink-faint"];
  return <span className={cx("inline-flex h-6 shrink-0 items-center rounded-md px-2 text-xs font-semibold", r[1], className)}>{r[0]}</span>;
}

export function Notice({ tone = "info", title, children, action }: { tone?: "info" | "warn" | "ok"; title?: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div role={tone === "warn" ? "alert" : "status"} className={cx("flex flex-col gap-1.5 rounded-xl border bg-surface p-3.5 text-[13px] leading-[18px]", tone === "warn" ? "border-neg" : tone === "ok" ? "border-pos" : "border-line")}>
      {title && <div className={cx("font-semibold", tone === "warn" ? "text-neg" : tone === "ok" ? "text-pos" : "text-ink")}>{title}</div>}
      {children && <div className="text-ink-muted">{children}</div>}
      {action && <div className="mt-1 flex flex-wrap gap-2">{action}</div>}
    </div>
  );
}

export function BigButton({ variant = "primary", className, children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "quiet" }) {
  return (
    <button
      {...rest}
      className={cx(
        "inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-lg px-4 text-[15px] font-semibold transition-colors disabled:pointer-events-none disabled:opacity-40",
        variant === "primary" ? "bg-ink text-on-ink hover:bg-parchment-hover" : "border border-line-strong bg-surface-raised text-ink hover:bg-surface-hover",
        className
      )}
    >
      {children}
    </button>
  );
}

/** Bottom action bar: pinned above the app's bottom nav on phones, inline on wider screens. */
export function ActionBar({ children, note }: { children: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="fixed inset-x-0 bottom-16 z-20 border-t border-line bg-surface/95 px-4 pb-3 pt-3 backdrop-blur lg:static lg:mt-2 lg:rounded-xl lg:border lg:px-4">
      {note && <div className="tnum mb-2 flex justify-between text-xs leading-4 text-ink-muted">{note}</div>}
      <div className="flex gap-2">{children}</div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className="text-[11px] font-semibold uppercase leading-[14px] tracking-[0.08em] text-ink-faint">{label}</span>
      {children}
      {hint && <span className="text-xs leading-4 text-ink-faint">{hint}</span>}
    </label>
  );
}

export const inputCls = "h-11 w-full min-w-0 rounded-lg border border-line-strong bg-surface-sunken px-3 text-sm text-ink placeholder:text-ink-faint focus:border-ink focus:outline-none";

/** Segmented control sized for thumbs (44 px). */
export function Seg<T extends string | number>({ value, options, onChange, label, cols }: { value: T; options: { value: T; label: React.ReactNode }[]; onChange: (v: T) => void; label: string; cols?: number }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid overflow-hidden rounded-lg border border-line-strong text-[13px]" style={{ gridTemplateColumns: `repeat(${cols ?? options.length}, minmax(0, 1fr))` }}>
      {options.map((o, i) => (
        <button
          key={String(o.value)}
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={cx("flex min-h-11 cursor-pointer items-center justify-center gap-1.5 px-1 text-center", i > 0 && "border-l border-line", o.value === value ? "bg-surface-hover font-semibold text-ink" : "text-ink-muted hover:text-ink")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
