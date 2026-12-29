import { RefreshCw, X } from "lucide-react";
import { useEffect, useState } from "react";

const CHECK_EVERY_MS = 10 * 60 * 1000;
const MIN_GAP_MS = 60 * 1000;

function entryScript(doc: Document): string | null {
  return doc.querySelector('script[type="module"][src]')?.getAttribute("src") ?? null;
}

/**
 * True once the server's index.html points at a different build than the one this tab is
 * running. Asset names carry a content hash, so a new entry script means a new release.
 */
function useNewBuildAvailable(indexUrl: string): boolean {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    const running = entryScript(document);
    if (!running) return;
    let stopped = false;
    let inFlight = false;
    let lastCheck = 0;
    const check = async () => {
      if (stopped || inFlight || document.visibilityState !== "visible") return;
      if (Date.now() - lastCheck < MIN_GAP_MS) return;
      inFlight = true;
      lastCheck = Date.now();
      try {
        const res = await fetch(indexUrl, { cache: "no-store" });
        if (!res.ok) return;
        const latest = entryScript(new DOMParser().parseFromString(await res.text(), "text/html"));
        if (!stopped && latest && latest !== running) {
          stopped = true;
          setAvailable(true);
        }
      } catch {
        // Offline or the server is restarting; look again later.
      } finally {
        inFlight = false;
      }
    };
    const onFocus = () => void check();
    const timer = window.setInterval(onFocus, CHECK_EVERY_MS);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [indexUrl]);

  return available;
}

/** Offers a reload when the app was updated while this tab was open. */
export function NewVersionBanner({ indexUrl }: { indexUrl: string }) {
  const available = useNewBuildAvailable(indexUrl);
  const [dismissed, setDismissed] = useState(false);
  if (!available || dismissed) return null;

  return (
    <div
      role="status"
      data-testid="new-version-banner"
      className="fixed bottom-[calc(20px+env(safe-area-inset-bottom,0px))] left-1/2 z-[70] flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-[3px] border border-[#d6a054]/40 bg-[#1d1915] py-2 pl-3.5 pr-2 text-xs text-[#f2ece1] shadow-[0_14px_34px_rgba(0,0,0,0.68)]"
    >
      <span>A new version is available.</span>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#d6a054]/50 bg-[#d6a054]/15 px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.04em] text-[#d6a054] transition hover:bg-[#d6a054]/25"
      >
        <RefreshCw className="h-3 w-3" />
        Reload
      </button>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => setDismissed(true)}
        className="rounded-[2px] p-1 text-[#f2ece1]/60 transition hover:text-[#f2ece1]"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
