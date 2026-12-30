import { BookOpen, X } from "lucide-react";
import { useRef, useState } from "react";
import { useBodyScrollLock } from "../lib/useDrawerBehavior";
import { StageControlButton } from "./StageControls";

interface GatefoldInteriorProps {
  title: string;
  interior: string;
  rightInterior?: string | null;
  cover: string | null;
}

export function GatefoldInterior({ title, interior, rightInterior, cover }: GatefoldInteriorProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState({ left: false, right: false });
  const [failed, setFailed] = useState(false);
  const ready = loaded.right && (!rightInterior || loaded.left);
  const status = failed ? "error" : ready ? "ready" : "loading";
  useBodyScrollLock(open);

  return (
    <>
      <StageControlButton
        icon={BookOpen}
        label="Gatefold"
        aria-label="Open gatefold"
        aria-haspopup="dialog"
        onClick={() => {
          setLoaded({ left: false, right: false });
          setFailed(false);
          setOpen(true);
          dialog.current?.showModal();
        }}
      />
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
          <div className="gatefold-spread" data-state={status} data-paired={Boolean(rightInterior)}>
            {status !== "ready" && (
              <p role="status" className="absolute inset-0 grid place-items-center text-sm">
                {status === "error" ? "Gatefold artwork is unavailable." : "Opening gatefold..."}
              </p>
            )}
            <img
              src={rightInterior || interior}
              alt={rightInterior ? `${title} (right panel)` : `${title} (gatefold interior)`}
              referrerPolicy="no-referrer"
              onLoad={() => setLoaded((cur) => ({ ...cur, right: true }))}
              onError={() => setFailed(true)}
              className="gatefold-right"
            />
            {(rightInterior || status === "ready") && (
              <img
                src={interior}
                alt={rightInterior ? `${title} (left panel)` : ""}
                referrerPolicy="no-referrer"
                onLoad={() => setLoaded((cur) => ({ ...cur, left: true }))}
                onError={() => setFailed(true)}
                className="gatefold-left"
              />
            )}
            {status === "ready" && cover && (
              <img src={cover} alt="" referrerPolicy="no-referrer" className="gatefold-front" />
            )}
          </div>
        )}
      </dialog>
    </>
  );
}
