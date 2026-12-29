import { BookOpen, X } from "lucide-react";
import { useRef, useState } from "react";
import { useBodyScrollLock } from "../lib/useDrawerBehavior";

interface GatefoldInteriorProps {
  title: string;
  interior: string;
  cover: string | null;
}

export function GatefoldInterior({ title, interior, cover }: GatefoldInteriorProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  useBodyScrollLock(open);

  return (
    <>
      <button
        type="button"
        aria-label="Open gatefold"
        aria-haspopup="dialog"
        onClick={(event) => {
          event.stopPropagation();
          setStatus("loading");
          setOpen(true);
          dialog.current?.showModal();
        }}
        className="absolute bottom-2 left-2 z-[4] inline-flex items-center gap-1.5 rounded-[2px] border border-ink/20 bg-canvas-deep/80 px-2.5 py-2 font-mono text-[10px] uppercase tracking-[0.07em] text-ink transition hover:border-accent"
      >
        <BookOpen aria-hidden="true" className="h-3 w-3" />
        Open gatefold
      </button>
      <dialog
        ref={dialog}
        aria-label={`${title} gatefold interior`}
        className="gatefold-viewer m-auto cursor-default overflow-visible border-0 bg-transparent p-0 text-ink"
        onClose={() => setOpen(false)}
        onKeyDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
      >
        <div className="mb-2 flex items-center justify-between gap-3">
          <span className="truncate font-serif">{title}</span>
          <button
            type="button"
            aria-label="Close gatefold"
            onClick={() => dialog.current?.close()}
            className="inline-flex shrink-0 items-center gap-2 rounded-[2px] border border-ink/20 bg-surface px-3 py-2 text-xs hover:border-accent"
          >
            <X aria-hidden="true" className="h-4 w-4" />
            Close
          </button>
        </div>
        {open && (
          <div className="gatefold-spread" data-state={status}>
            {status !== "ready" && (
              <p role="status" className="absolute inset-0 grid place-items-center text-sm">
                {status === "error" ? "Gatefold artwork is unavailable." : "Opening gatefold..."}
              </p>
            )}
            <img
              src={interior}
              alt={`${title} (gatefold interior)`}
              referrerPolicy="no-referrer"
              onLoad={() => setStatus("ready")}
              onError={() => setStatus("error")}
              className="gatefold-right"
            />
            {status === "ready" && (
              <>
                <img src={interior} alt="" referrerPolicy="no-referrer" className="gatefold-left" />
                {cover && <img src={cover} alt="" referrerPolicy="no-referrer" className="gatefold-front" />}
              </>
            )}
          </div>
        )}
      </dialog>
    </>
  );
}
