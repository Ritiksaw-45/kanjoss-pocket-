import { useId } from 'react';

export type KanjoosMood = 'happy' | 'saving' | 'thinking' | 'alert' | 'celebrate';

const SIZES = {
  xs: 34,
  sm: 50,
  md: 78,
  lg: 116,
} as const;

/**
 * Volumetric 3D-style animated mascot for Kanjoos Pocket AI: a glossy clay-render
 * thrifty pocket pouch with a floating rupee coin, specular highlights, depth
 * shading, a soft contact shadow and contextual moods. CSS perspective gives a
 * gentle 3D turn; motion automatically respects prefers-reduced-motion.
 * Self-contained SVG — no external assets or API keys.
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
  const id = (name: string) => `kj-${name}-${uid}`;

  return (
    <span className={`kanjoos-3d-stage inline-flex items-end gap-2 ${className}`}>
      <svg
        width={px}
        height={px}
        viewBox="0 0 140 140"
        fill="none"
        role={message ? 'img' : undefined}
        aria-label={message ? `Kanjoos mascot: ${message}` : undefined}
        aria-hidden={message ? undefined : true}
        className="kanjoos-3d-figure shrink-0 overflow-visible"
      >
        <defs>
          {/* Clay-like radial body shading with cool cyan key light and deep ocean shadow */}
          <radialGradient id={id('body')} cx="0" cy="0" r="1" gradientTransform="translate(48 50) rotate(52) scale(100 96)" gradientUnits="userSpaceOnUse">
            <stop stopColor="#A5F3FC" />
            <stop offset="0.22" stopColor="#3DD9EE" />
            <stop offset="0.58" stopColor="#0891B2" />
            <stop offset="0.86" stopColor="#0C5D7A" />
            <stop offset="1" stopColor="#063A52" />
          </radialGradient>
          <radialGradient id={id('belly')} cx="0" cy="0" r="1" gradientTransform="translate(62 84) rotate(78) scale(44 34)" gradientUnits="userSpaceOnUse">
            <stop stopColor="#CFFAFE" stopOpacity="0.44" />
            <stop offset="0.65" stopColor="#67E8F9" stopOpacity="0.14" />
            <stop offset="1" stopColor="#083344" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={id('ear')} x1="16" y1="46" x2="42" y2="76" gradientUnits="userSpaceOnUse">
            <stop stopColor="#22D3EE" />
            <stop offset="0.6" stopColor="#0E7490" />
            <stop offset="1" stopColor="#083344" />
          </linearGradient>
          <linearGradient id={id('foot')} x1="34" y1="112" x2="58" y2="130" gradientUnits="userSpaceOnUse">
            <stop stopColor="#0E7490" />
            <stop offset="1" stopColor="#063A52" />
          </linearGradient>
          <linearGradient id={id('slot')} x1="70" y1="46" x2="70" y2="60" gradientUnits="userSpaceOnUse">
            <stop stopColor="#042634" />
            <stop offset="1" stopColor="#0B6A85" />
          </linearGradient>
          <radialGradient id={id('coin')} cx="0" cy="0" r="1" gradientTransform="translate(60 20) rotate(48) scale(20 20)" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FFF6C9" />
            <stop offset="0.42" stopColor="#FCD34D" />
            <stop offset="0.82" stopColor="#E9A020" />
            <stop offset="1" stopColor="#B9720C" />
          </radialGradient>
          <linearGradient id={id('coin-edge')} x1="48" y1="12" x2="84" y2="36" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FBBF24" />
            <stop offset="1" stopColor="#92400E" />
          </linearGradient>
          <radialGradient id={id('eye')} cx="0" cy="0" r="1" gradientTransform="translate(50 80) rotate(60) scale(12 14)" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FFFFFF" />
            <stop offset="0.75" stopColor="#E0F7FA" />
            <stop offset="1" stopColor="#9ACAD6" />
          </radialGradient>
          <radialGradient id={id('blush')} cx="0" cy="0" r="1" gradientTransform="translate(38 97) rotate(90) scale(6 9)" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FDA4AF" stopOpacity="0.72" />
            <stop offset="1" stopColor="#FDA4AF" stopOpacity="0" />
          </radialGradient>
          <radialGradient id={id('shadow')} cx="0" cy="0" r="1" gradientTransform="translate(70 128) rotate(90) scale(7 36)" gradientUnits="userSpaceOnUse">
            <stop stopColor="#082F49" stopOpacity="0.62" />
            <stop offset="1" stopColor="#082F49" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={id('gloss')} x1="30" y1="54" x2="56" y2="84" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FFFFFF" stopOpacity="0.62" />
            <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Contact shadow shrinks as the character bobs */}
        <ellipse className="kanjoos-shadow" cx="70" cy="128" rx="36" ry="7" fill={`url(#${id('shadow')})`} />

        {/* Ambient sparkles */}
        {(isCelebrate || mood === 'happy') && (
          <g className="kanjoos-sparkle" fill="#FBBF24">
            <path d="M18 44l2.4 6.2L26.6 52.6l-6.2 2.4L18 61.2l-2.4-6.2L9.4 52.6l6.2-2.4L18 44z" />
            <path d="M120 40l2 5.1 5.1 2-5.1 2-2 5.1-2-5.1-5.1-2 5.1-2L120 40z" />
          </g>
        )}

        {/* Floating 3D rupee coin with thickness edge and specular glint */}
        <g className="kanjoos-coin">
          <ellipse cx="73" cy="25" rx="14" ry="14.5" fill={`url(#${id('coin-edge')})`} />
          <circle cx="70" cy="22" r="14" fill={`url(#${id('coin')})`} stroke="#B9720C" strokeWidth="1.5" />
          <circle cx="70" cy="22" r="10.5" stroke="#FFF3C4" strokeWidth="1.2" opacity="0.85" />
          <path d="M62 15c2.5-3.2 6.4-4.6 10.5-4" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" opacity="0.75" />
          <path d="M64.5 16.5h11M64.5 20.5h11M70 16.5v12.5M64.5 25.5l5.5-5 5.5 5" stroke="#8A4B06" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </g>

        {/* Volumetric body group */}
        <g className="kanjoos-bob">
          {/* 3D ears with dark depth behind the pouch */}
          <path d="M30 56c-11-9-18-3-15 9l5 14 12-8z" fill="#063A52" />
          <path d="M28 52c-10-8-16-2-13 9l5 13 10-7z" fill={`url(#${id('ear')})`} />
          <path d="M18 56c1.5-3 4-4.5 6.5-4" stroke="#A5F3FC" strokeWidth="2" strokeLinecap="round" opacity="0.55" />

          <path d="M110 56c11-9 18-3 15 9l-5 14-12-8z" fill="#063A52" />
          <path d="M112 52c10-8 16-2 13 9l-5 13-10-7z" fill={`url(#${id('ear')})`} />
          <path d="M122 56c-1.5-3-4-4.5-6.5-4" stroke="#A5F3FC" strokeWidth="2" strokeLinecap="round" opacity="0.45" />

          {/* Extruded feet */}
          <ellipse cx="50" cy="123" rx="10" ry="5" fill="#042634" />
          <ellipse cx="50" cy="120.5" rx="9.5" ry="4.5" fill={`url(#${id('foot')})`} />
          <ellipse cx="90" cy="123" rx="10" ry="5" fill="#042634" />
          <ellipse cx="90" cy="120.5" rx="9.5" ry="4.5" fill={`url(#${id('foot')})`} />

          {/* Main rounded pouch with 3D rim light and clay shading */}
          <path
            d="M26 68c0-16 13-28 29-28h30c16 0 29 12 29 28v25c0 19-14 32-33 32H59c-19 0-33-13-33-32V68z"
            fill={`url(#${id('body')})`}
            stroke="#7DD3E8"
            strokeOpacity="0.45"
            strokeWidth="1.2"
          />
          {/* Soft belly volume + specular sheen */}
          <path
            d="M26 68c0-16 13-28 29-28h30c16 0 29 12 29 28v25c0 19-14 32-33 32H59c-19 0-33-13-33-32V68z"
            fill={`url(#${id('belly')})`}
          />
          <path d="M36 67c0-9 7-16 16-16 4 0 7 1 10 3-12 4-19 12-20 25-3-3-6-7-6-12z" fill={`url(#${id('gloss')})`} />
          <path d="M38 119c18 10 46 10 64 0" stroke="#042634" strokeWidth="2.5" strokeLinecap="round" opacity="0.28" />

          {/* Recessed 3D coin slot with bright upper lip */}
          <rect x="41" y="46" width="58" height="12" rx="6" fill="#063A52" opacity="0.85" />
          <rect x="45" y="48.5" width="50" height="7" rx="3.5" fill={`url(#${id('slot')})`} />
          <path d="M47 47.5h46" stroke="#A5F3FC" strokeWidth="1.6" strokeLinecap="round" opacity="0.8" />

          {/* Eye sockets for depth */}
          <ellipse cx="54" cy="84" rx="9.5" ry="10.5" fill="#063A52" opacity="0.22" />
          <ellipse cx="86" cy="84" rx="9.5" ry="10.5" fill="#063A52" opacity="0.22" />

          {/* Blinking glossy 3D eyes */}
          <g className="kanjoos-blink">
            <ellipse cx="54" cy="83" rx="8" ry="9" fill={`url(#${id('eye')})`} />
            <ellipse cx="86" cy="83" rx="8" ry="9" fill={`url(#${id('eye')})`} />
            <circle cx={isThinking ? 57 : 55.5} cy="84" r="4.2" fill="#082F49" />
            <circle cx={isThinking ? 89 : 87.5} cy="84" r="4.2" fill="#082F49" />
            <circle cx={isThinking ? 58.5 : 57} cy="82.4" r="1.5" fill="#FFFFFF" />
            <circle cx={isThinking ? 90.5 : 89} cy="82.4" r="1.5" fill="#FFFFFF" />
          </g>

          {/* Mood eyebrows */}
          {isAlert && (
            <g stroke="#063A52" strokeWidth="2.6" strokeLinecap="round">
              <path d="M45 70l12 3.5" />
              <path d="M95 70l-12 3.5" />
            </g>
          )}
          {isThinking && <path d="M80 69l12-3.5" stroke="#063A52" strokeWidth="2.6" strokeLinecap="round" />}

          {/* Soft 3D blush */}
          <ellipse cx="42" cy="97" rx="7" ry="4.5" fill={`url(#${id('blush')})`} />
          <ellipse cx="98" cy="97" rx="7" ry="4.5" fill={`url(#${id('blush')})`} />

          {/* Mouth */}
          {isAlert ? (
            <path d="M62 102c4-3.5 12-3.5 16 0" stroke="#E0F7FA" strokeWidth="2.8" strokeLinecap="round" />
          ) : isCelebrate ? (
            <g>
              <path d="M58 97c4 11 20 11 24 0z" fill="#063A52" />
              <path d="M63 102c4 4 10 4 14 0z" fill="#FB7185" opacity="0.8" />
            </g>
          ) : (
            <path d="M61 98c4 6 14 6 18 0" stroke="#E0F7FA" strokeWidth="3" strokeLinecap="round" />
          )}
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
