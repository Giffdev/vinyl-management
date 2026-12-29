import { useId, useState, type CSSProperties } from "react";

const MAX_SHELLS = 3;

/*
 * Detail-stage cassette geometry, in unscaled stage pixels. The case lies flat like a Norelco
 * case seen from the front (109 × 69 mm, ~1.58:1); a set of tapes comes in a box of the same
 * shape. Shells keep a real shell's 100 × 64 mm and rise straight up out of the top edge.
 */
const CASE_W = 360;
const CASE_H = 228;
const CASE_PAD = 8;
const BOX_PAD = 14;
const SHELL_W = 336;
const SHELL_H = 215;
const SHELL_RISE = 140;
const SHELL_STEP = 50;

export interface CassetteStageGeometry {
  boxed: boolean;
  shells: number;
  /** Stage size: the case plus the shells standing out above it. */
  width: number;
  height: number;
  caseW: number;
  caseH: number;
  /** Side of the square cover art and where it sits inside the case. */
  art: number;
  artX: number;
  artY: number;
  shellW: number;
  shellH: number;
  shellX: number;
  /** How far the front shell stands above the case, and the extra lift for each tape behind it. */
  rise: number;
  step: number;
}

export function cassetteShellCount(count: number): number {
  return Math.min(MAX_SHELLS, Math.max(1, count));
}

export function cassetteStageGeometry(count: number, boxed: boolean): CassetteStageGeometry {
  const shells = cassetteShellCount(count);
  const pad = boxed ? BOX_PAD : CASE_PAD;
  const art = CASE_H - pad * 2;
  return {
    boxed,
    shells,
    width: CASE_W,
    height: CASE_H + SHELL_RISE + (shells - 1) * SHELL_STEP,
    caseW: CASE_W,
    caseH: CASE_H,
    art,
    artX: boxed ? (CASE_W - art) / 2 : CASE_PAD,
    artY: pad,
    shellW: SHELL_W,
    shellH: SHELL_H,
    shellX: (CASE_W - SHELL_W) / 2,
    rise: SHELL_RISE,
    step: SHELL_STEP,
  };
}

export function cassetteStageVars(g: CassetteStageGeometry): CSSProperties {
  return {
    "--cas-stage-w": `${g.width}px`,
    "--cas-stage-h": `${g.height}px`,
    "--cas-w": `${g.caseW}px`,
    "--cas-art": `${g.art}px`,
    "--cas-art-x": `${g.artX}px`,
    "--cas-art-y": `${g.artY}px`,
    "--shell-w": `${g.shellW}px`,
    "--shell-h": `${g.shellH}px`,
    "--shell-x": `${g.shellX}px`,
    "--shell-rise": `${g.rise}px`,
    "--shell-step": `${g.step}px`,
  } as CSSProperties;
}

/**
 * One cassette shell, drawn flat: label with its side letter, the reel window and the head opening.
 * With a photo of the real shell, the photo fills the outline instead.
 */
export function CassetteShellSvg({ side = "A", image }: { side?: string; image?: string }) {
  const uid = useId().replace(/:/g, "");
  const sheenId = `cassette-sheen-${uid}`;
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const photo = image && image !== failedImage ? image : undefined;
  return (
    <svg viewBox="0 0 200 128" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id={sheenId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.12" />
          <stop offset="0.45" stopColor="#ffffff" stopOpacity="0.02" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        {photo && (
          <clipPath id={`cassette-photo-${uid}`}>
            <rect x="1" y="1" width="198" height="126" rx="8" />
          </clipPath>
        )}
      </defs>
      {photo ? (
        <>
          <image
            href={photo}
            x="1"
            y="1"
            width="198"
            height="126"
            preserveAspectRatio="xMidYMid slice"
            clipPath={`url(#cassette-photo-${uid})`}
            data-testid="cassette-shell-photo"
            onError={() => setFailedImage(photo)}
          />
          <rect x="1" y="1" width="198" height="126" rx="8" fill="none" stroke="rgba(242,236,225,0.18)" />
          <rect x="1" y="1" width="198" height="126" rx="8" fill={`url(#${sheenId})`} />
        </>
      ) : (
        <CassetteShellDrawing side={side} sheenId={sheenId} />
      )}
    </svg>
  );
}

function CassetteShellDrawing({ side, sheenId }: { side: string; sheenId: string }) {
  return (
    <>
      <rect x="1" y="1" width="198" height="126" rx="8" fill="#1d1a17" stroke="rgba(242,236,225,0.18)" />
      <rect x="13" y="9" width="174" height="80" rx="4" fill="#e9dfcc" />
      <rect x="13" y="9" width="174" height="15" rx="4" fill="var(--detail-accent, #d6a054)" />
      <rect x="13" y="20" width="174" height="4" fill="var(--detail-accent, #d6a054)" />
      <text x="22" y="20.5" fontSize="11" fontWeight="700" fontFamily="ui-monospace, monospace" fill="#1d1a17">
        {side}
      </text>
      <rect x="22" y="30" width="96" height="3" rx="1.5" fill="rgba(29,26,23,0.42)" />
      <rect x="22" y="37" width="62" height="2.5" rx="1.25" fill="rgba(29,26,23,0.26)" />
      <rect x="54" y="45" width="92" height="34" rx="5" fill="#13110f" stroke="rgba(29,26,23,0.5)" />
      <circle cx="78" cy="62" r="14" fill="#3a2a1f" />
      <circle cx="122" cy="62" r="10" fill="#3a2a1f" />
      {[78, 122].map((cx) => (
        <g key={cx} className="cassette-reel">
          <circle cx={cx} cy="62" r="7" fill="#ece6da" />
          <circle cx={cx} cy="62" r="4.4" fill="#13110f" />
          <circle
            cx={cx}
            cy="62"
            r="3.3"
            fill="none"
            stroke="#ece6da"
            strokeWidth="1.6"
            strokeDasharray="1.7 1.75"
          />
        </g>
      ))}
      <path d="M48 127 L57 100 H143 L152 127 Z" fill="#2a2622" stroke="rgba(242,236,225,0.14)" />
      <circle cx="69" cy="116" r="3.2" fill="#0b0a09" />
      <circle cx="131" cy="116" r="3.2" fill="#0b0a09" />
      <rect x="93" y="109" width="14" height="9" rx="1" fill="#0b0a09" />
      {[
        [8, 8],
        [192, 8],
        [8, 120],
        [192, 120],
        [100, 95],
      ].map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="2.4" fill="#3a3530" />
      ))}
      <rect x="1" y="1" width="198" height="126" rx="8" fill={`url(#${sheenId})`} />
    </>
  );
}

/**
 * Tape shells standing up out of the top of a cassette's case on the detail stage, one per tape
 * (up to three, each a step higher), rising once the cover has landed. VinylStage's retractDiscs
 * slides them back down into the case before the page closes. The reels of the tape that is
 * playing turn. Shell photos, when Discogs has them, come side A then side B for each tape.
 */
export function CassetteShells({
  count,
  enterDelayMs,
  holdForFlight,
  spinningIdx = null,
  images = [],
}: {
  count: number;
  enterDelayMs: number;
  holdForFlight: boolean;
  spinningIdx?: number | null;
  images?: string[];
}) {
  const shown = cassetteShellCount(count);
  const photosPerTape = images.length >= shown * 2 ? 2 : 1;
  return (
    <div
      key={holdForFlight ? "held" : "out"}
      className="cassette-shells"
      data-testid="cassette-shells"
      data-held={holdForFlight || undefined}
      style={{ "--n": shown } as CSSProperties}
      aria-hidden="true"
    >
      {Array.from({ length: shown }, (_, k) => {
        const i = shown - 1 - k;
        return (
          <div
            key={i}
            className="cassette-shell"
            data-shell-idx={i}
            data-spinning={spinningIdx === i || undefined}
            style={{ "--i": i, "--enter-delay": `${enterDelayMs + i * 90}ms` } as CSSProperties}
          >
            <CassetteShellSvg image={images[i * photosPerTape]} />
          </div>
        );
      })}
    </div>
  );
}

/**
 * The case the stage's cover art sits in: a clear Norelco case with the J-card's notes panel
 * beside the art, or a matte box with a spine for a set of tapes. It is drawn around the square
 * art so the shelf-to-stage flight still lands art on art, and fades in once the cover lands.
 */
export function CassetteCase({
  boxed,
  holdForFlight,
  isClosing,
}: {
  boxed: boolean;
  holdForFlight: boolean;
  isClosing: boolean;
}) {
  const state = {
    "data-held": holdForFlight || undefined,
    "data-closing": isClosing || undefined,
    "aria-hidden": true,
  } as const;
  if (boxed) {
    return (
      <span
        key={holdForFlight ? "held" : "shown"}
        className="cassette-case cassette-box"
        data-testid="cassette-case"
        data-case="box"
        {...state}
      >
        <span className="cassette-box-spine" />
      </span>
    );
  }
  return (
    <>
      <span
        key={holdForFlight ? "held" : "shown"}
        className="cassette-case cassette-norelco"
        data-testid="cassette-case"
        data-case="norelco"
        {...state}
      >
        <span className="cassette-case-jcard" />
      </span>
      <span
        key={holdForFlight ? "glass-held" : "glass-shown"}
        className="cassette-case cassette-case-glass"
        {...state}
      />
    </>
  );
}
