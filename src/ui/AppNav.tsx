import type { ReactElement } from "react";
import { cx } from "./format";

// The phone tab bar shared by every page (hidden from lg up, where the
// header carries the links). Plain links: the app has no client router, so
// switching pages is a page load. On the Builder, Squad draft and Roster are
// in-page (scroll to the draft, open the roster drawer) via the callbacks.

export type AppTab = "builder" | "draft" | "battles" | "roster";

const ICONS: Record<AppTab, ReactElement> = {
  builder: (
    <>
      <rect x="1.5" y="4" width="3.5" height="8" rx="1" />
      <rect x="6.25" y="2.5" width="3.5" height="11" rx="1" />
      <rect x="11" y="4" width="3.5" height="8" rx="1" />
    </>
  ),
  draft: (
    <>
      <circle cx="4" cy="8" r="2" />
      <circle cx="12" cy="4" r="2" />
      <circle cx="12" cy="12" r="2" />
      <path d="M6 7.2l4-2.3M6 8.8l4 2.3" />
    </>
  ),
  battles: <path d="M3 13L13 3M10 3h3v3M13 13L3 3M3 6V3h3" />,
  roster: (
    <>
      <circle cx="8" cy="5.5" r="2.5" />
      <path d="M3 14c.6-2.8 2.6-4 5-4s4.4 1.2 5 4" />
    </>
  ),
};

const TABS: { id: AppTab; label: string; href: string }[] = [
  { id: "builder", label: "Builder", href: "/" },
  { id: "draft", label: "Squad draft", href: "/#draft" },
  { id: "battles", label: "Battles", href: "/battles" },
  { id: "roster", label: "Roster", href: "/?roster=1" },
];

export function AppNav({ current, onTab }: { current: AppTab; onTab?: Partial<Record<AppTab, () => void>> }) {
  return (
    <nav aria-label="App" className="fixed inset-x-0 bottom-0 z-30 grid h-16 grid-cols-4 border-t border-line bg-surface/95 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
      {TABS.map((t) => {
        const active = t.id === current;
        const handler = onTab?.[t.id];
        return (
          <a
            key={t.id}
            href={t.href}
            aria-current={active ? "page" : undefined}
            onClick={
              handler
                ? (e) => {
                    e.preventDefault();
                    handler();
                  }
                : undefined
            }
            className={cx("m-1 flex flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] no-underline", active ? "bg-surface-hover font-semibold text-ink" : "text-ink-faint")}
          >
            <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" aria-hidden="true">
              {ICONS[t.id]}
            </svg>
            {t.label}
          </a>
        );
      })}
    </nav>
  );
}
