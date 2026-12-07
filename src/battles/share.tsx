import { useMutation } from "convex/react";
import * as React from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { cx } from "../ui/format";

// Share a saved battle: turns on public viewing for it, then hands over the
// /b/<id> link (the phone's share sheet where there is one, else the
// clipboard). Sharing stays on until "Stop sharing".

export const shareUrl = (id: string) => `${window.location.origin}/b/${id}`;

export function ShareButton({ id, token, shared, title, onChange }: { id: Id<"battleReports">; token: string; shared: boolean; title: string; onChange: (shared: boolean) => void }) {
  const setShared = useMutation(api.battleReports.setShared);
  const [note, setNote] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function share() {
    setBusy(true);
    setNote(null);
    try {
      if (!shared) {
        await setShared({ token, id, shared: true });
        onChange(true);
      }
      const url = shareUrl(id);
      const nav = navigator as Navigator & { share?: (d: { title?: string; url: string }) => Promise<void> };
      if (nav.share && window.matchMedia("(pointer: coarse)").matches) {
        await nav.share({ title, url }).catch(() => {});
        setNote("Shared. Anyone with the link can view it.");
      } else {
        await navigator.clipboard.writeText(url);
        setNote("Link copied. Anyone with it can view this battle.");
      }
    } catch {
      setNote(shared ? `Link: ${shareUrl(id)}` : "Couldn't turn on sharing. Try again.");
    } finally {
      setBusy(false);
    }
  }
  async function stop() {
    setBusy(true);
    try {
      await setShared({ token, id, shared: false });
      onChange(false);
      setNote("Sharing off. The link no longer opens this battle.");
    } catch {
      setNote("Couldn't turn sharing off. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex gap-2">
        <button
          onClick={() => void share()}
          disabled={busy || !token}
          className={cx("inline-flex h-12 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border px-4 text-[15px] font-semibold disabled:opacity-40", shared ? "border-pos/60 text-ink" : "border-line-strong bg-surface-raised text-ink")}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
            <path d="M8 10V2M5 5l3-3 3 3M3 8v5.5h10V8" />
          </svg>
          {shared ? "Copy share link" : "Share"}
        </button>
        {shared && (
          <button onClick={() => void stop()} disabled={busy} className="h-12 shrink-0 cursor-pointer rounded-lg px-3 text-sm text-ink-muted underline disabled:opacity-40">
            Stop sharing
          </button>
        )}
      </div>
      <span role="status" className="text-xs leading-4 text-ink-faint">
        {note ?? (shared ? "Shared · anyone with the link can view it, read-only." : "Makes a read-only link anyone can open.")}
      </span>
    </div>
  );
}
