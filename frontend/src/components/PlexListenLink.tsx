import { ExternalLink } from "lucide-react";

const LINK_CLASS =
  "inline-flex items-center gap-1 rounded-[2px] border border-[rgba(246,241,232,0.2)] px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.07em] text-[rgba(246,241,232,0.78)] transition hover:border-[var(--detail-accent)] hover:text-[#f6f1e8]";

/** iPhones and iPads (including iPadOS reporting as a Mac) open the Plex app instead of the web. */
function isAppleMobile(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

interface PlexListenLinkProps {
  webUrl?: string | null;
  appUrl?: string | null;
}

/** Opens the matching album on the owner's Plex server, full tracks included. */
export function PlexListenLink({ webUrl, appUrl }: PlexListenLinkProps) {
  if (!webUrl) return null;
  const useApp = Boolean(appUrl) && isAppleMobile();
  return (
    <a
      href={useApp ? (appUrl as string) : webUrl}
      {...(useApp ? {} : { target: "_blank", rel: "noopener noreferrer" })}
      title="Open this album on Plex"
      className={LINK_CLASS}
    >
      <span>Play on Plex</span>
      <ExternalLink className="h-2.5 w-2.5" />
    </a>
  );
}
