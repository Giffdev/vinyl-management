import { useId, type CSSProperties } from "react";

const MAX_SHELLS = 3;

/** One cassette shell, drawn flat: label with its side letter, the reel window and the head opening. */
export function CassetteShellSvg({ side = "A" }: { side?: string }) {
  const sheenId = `cassette-sheen-${useId().replace(/:/g, "")}`;
  return (
    <svg viewBox="0 0 200 128" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id={sheenId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.12" />
          <stop offset="0.45" stopColor="#ffffff" stopOpacity="0.02" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>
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
        <g key={cx}>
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
    </svg>
  );
}

/**
 * Tape shells peeking out from behind a cassette's J-card on the detail stage, one per tape
 * (up to three), sliding out once the cover has landed and back in when the page closes.
 */
export function CassetteShells({
  count,
  enterDelayMs,
  holdForFlight,
  isClosing,
}: {
  count: number;
  enterDelayMs: number;
  holdForFlight: boolean;
  isClosing: boolean;
}) {
  const shown = Math.min(MAX_SHELLS, Math.max(1, count));
  return (
    <div
      key={holdForFlight ? "held" : "out"}
      className="cassette-shells"
      data-testid="cassette-shells"
      data-held={holdForFlight || undefined}
      data-closing={isClosing || undefined}
      aria-hidden="true"
    >
      {Array.from({ length: shown }, (_, k) => {
        const i = shown - 1 - k;
        return (
          <div
            key={i}
            className="cassette-shell"
            data-shell-idx={i}
            style={{ "--i": i, "--enter-delay": `${enterDelayMs + i * 90}ms` } as CSSProperties}
          >
            <CassetteShellSvg />
          </div>
        );
      })}
    </div>
  );
}
