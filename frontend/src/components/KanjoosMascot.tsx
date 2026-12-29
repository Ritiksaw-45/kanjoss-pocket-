import { useId } from 'react';

export type KanjoosMood = 'happy' | 'saving' | 'thinking' | 'alert' | 'celebrate';

const SIZES = {
  xs: 34,
  sm: 48,
  md: 72,
  lg: 108,
} as const;

/**
 * Original lightweight SVG mascot for Kanjoos Pocket AI: a thrifty pocket
 * coin-saver with blinking eyes, a bouncing rupee coin and contextual moods.
 * Motion is CSS-only and automatically disabled under prefers-reduced-motion.
 */
export function KanjoosMascot({
  mood = 'happy',
  size = 'sm',
  message,
  className = '',
}: {
  mood?: KanjoosMood;
  size?: keyof typeof SIZES;
  message?: string;
  className?: string;
}) {
  const uid = useId().replace(/:/g, '');
  const px = SIZES[size];
  const isThinking = mood === 'thinking';
  const isAlert = mood === 'alert';
  const isCelebrate = mood === 'celebrate' || mood === 'saving';

  return (
    <span className={`inline-flex items-end gap-2 ${className}`}>
      <svg
        width={px}
        height={px}
        viewBox="0 0 120 120"
        fill="none"
        role={message ? 'img' : undefined}
        aria-label={message ? `Kanjoos mascot: ${message}` : undefined}
        aria-hidden={message ? undefined : true}
        className="shrink-0 overflow-visible"
      >
        <defs>
          <linearGradient id={`kj-body-${uid}`} x1="18" y1="24" x2="104" y2="110" gradientUnits="userSpaceOnUse">
            <stop stopColor="#7B5CFA" />
            <stop offset="0.55" stopColor="#5B4CE6" />
            <stop offset="1" stopColor="#2563EB" />
          </linearGradient>
          <linearGradient id={`kj-coin-${uid}`} x1="46" y1="6" x2="74" y2="34" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FFE28A" />
            <stop offset="1" stopColor="#F5B82E" />
          </linearGradient>
        </defs>

        {/* Sparkles */}
        {(isCelebrate || mood === 'happy') && (
          <g className="kanjoos-sparkle" fill="#F5B82E">
            <path d="M18 38l2.2 5.8L26 46l-5.8 2.2L18 54l-2.2-5.8L10 46l5.8-2.2L18 38z" />
            <path d="M100 42l1.8 4.6L106 48l-4.6 1.8L100 54l-1.8-4.2L94 48l4.2-1.4L100 42z" />
          </g>
        )}

        {/* Bouncing rupee coin above the pocket slot */}
        <g className="kanjoos-coin">
          <circle cx="60" cy="22" r="13" fill={`url(#kj-coin-${uid})`} stroke="#D98A0D" strokeWidth="2" />
          <circle cx="60" cy="22" r="9.5" stroke="#FFF2C4" strokeWidth="1.2" opacity="0.8" />
          <path d="M55 17h10M55 21h10M60 17v12M55 26l5-5 5 5" stroke="#8A5A06" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </g>

        {/* Body group gently bobs */}
        <g className="kanjoos-bob">
          {/* Little pocket ears */}
          <path d="M28 50c-9-7-14-2-11 8l5 12 9-6z" fill="#4338CA" />
          <path d="M92 50c9-7 14-2 11 8l-5 12-9-6z" fill="#4338CA" />

          {/* Pocket pouch */}
          <path
            d="M22 60c0-13 11-23 25-23h26c14 0 25 10 25 23v24c0 17-13 29-30 29h-16c-17 0-30-12-30-29V60z"
            fill={`url(#kj-body-${uid})`}
          />
          {/* Pocket lip / saving slot */}
          <rect x="34" y="43" width="52" height="9" rx="4.5" fill="#1E1B4B" opacity="0.72" />
          <rect x="43" y="45.5" width="34" height="3.5" rx="1.75" fill="#C7D2FE" opacity="0.75" />
          {/* Soft highlight */}
          <path d="M32 62c0-8 7-14 15-14" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" opacity="0.32" />

          {/* Eyes (blink) */}
          <g className="kanjoos-blink" fill="#FFFFFF">
            <ellipse cx="46" cy="76" rx="7" ry="8" />
            <ellipse cx="74" cy="76" rx="7" ry="8" />
          </g>
          <g fill="#0F1D3F">
            <circle cx={isThinking ? 48 : 47} cy="77" r="3.5" />
            <circle cx={isThinking ? 76 : 75} cy="77" r="3.5" />
          </g>
          {/* Eyebrows for moods */}
          {isAlert && (
            <g stroke="#1E1B4B" strokeWidth="2.4" strokeLinecap="round">
              <path d="M39 65l10 3" />
              <path d="M81 65l-10 3" />
            </g>
          )}
          {isThinking && <path d="M66 63l10-3" stroke="#1E1B4B" strokeWidth="2.4" strokeLinecap="round" />}

          {/* Rosy cheeks */}
          <ellipse cx="36" cy="87" rx="5" ry="3" fill="#F472B6" opacity="0.5" />
          <ellipse cx="84" cy="87" rx="5" ry="3" fill="#F472B6" opacity="0.5" />

          {/* Mouth */}
          {isAlert ? (
            <path d="M53 92c3-3 11-3 14 0" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" />
          ) : isCelebrate ? (
            <path d="M49 88c3 9 19 9 22 0z" fill="#FFFFFF" />
          ) : (
            <path d="M51 89c4 5 14 5 18 0" stroke="#FFFFFF" strokeWidth="2.8" strokeLinecap="round" />
          )}

          {/* Tiny feet */}
          <ellipse cx="44" cy="111" rx="9" ry="4" fill="#312E81" />
          <ellipse cx="76" cy="111" rx="9" ry="4" fill="#312E81" />
        </g>
      </svg>

      {message && (
        <span className="rounded-xl rounded-bl-sm border border-primary/20 bg-primary/10 px-2.5 py-1.5 text-[11px] font-medium leading-snug text-ink">
          {message}
        </span>
      )}
    </span>
  );
}
