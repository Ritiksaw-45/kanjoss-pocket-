import { useId } from 'react';

export type KanjoosMood = 'happy' | 'saving' | 'thinking' | 'alert' | 'celebrate';

const SIZES = {
  xs: 38,
  sm: 58,
  md: 92,
  lg: 136,
} as const;

/**
 * Wild, expressive 3D-style Kanjoos mascot: a glossy clay-render pocket creature
 * with oversized bulging eyes, a spiky tuft, a mischievous toothy grin, orbiting
 * rupee coins and electric cyan sparks. CSS perspective adds a lively 3D roll;
 * motion automatically respects prefers-reduced-motion.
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
        viewBox="0 0 160 160"
        fill="none"
        role={message ? 'img' : undefined}
        aria-label={message ? `Kanjoos mascot: ${message}` : undefined}
        aria-hidden={message ? undefined : true}
        className="kanjoos-3d-figure shrink-0 overflow-visible"
      >
        <defs>
          {/* Volumetric clay shading with electric cyan key light and deep ocean shadow */}
          <radialGradient id={id('body')} cx="0" cy="0" r="1" gradientTransform="translate(56 56) rotate(52) scale(112 108)" gradientUnits="userSpaceOnUse">
            <stop stopColor="#CFFAFE" />
            <stop offset="0.18" stopColor="#67E8F9" />
            <stop offset="0.52" stopColor="#06B6D4" />
            <stop offset="0.82" stopColor="#0E7490" />
            <stop offset="1" stopColor="#063A52" />
          </radialGradient>
          <radialGradient id={id('belly')} cx="0" cy="0" r="1" gradientTransform="translate(72 98) rotate(80) scale(50 38)" gradientUnits="userSpaceOnUse">
            <stop stopColor="#ECFEFF" stopOpacity="0.58" />
            <stop offset="0.62" stopColor="#67E8F9" stopOpacity="0.18" />
            <stop offset="1" stopColor="#083344" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={id('ear')} x1="16" y1="52" x2="48" y2="88" gradientUnits="userSpaceOnUse">
            <stop stopColor="#22D3EE" />
            <stop offset="0.58" stopColor="#0E7490" />
            <stop offset="1" stopColor="#063A52" />
          </linearGradient>
          <linearGradient id={id('tuft')} x1="68" y1="10" x2="100" y2="52" gradientUnits="userSpaceOnUse">
            <stop stopColor="#A5F3FC" />
            <stop offset="0.55" stopColor="#06B6D4" />
            <stop offset="1" stopColor="#0E7490" />
          </linearGradient>
          <linearGradient id={id('foot')} x1="40" y1="124" x2="68" y2="146" gradientUnits="userSpaceOnUse">
            <stop stopColor="#0E7490" />
            <stop offset="1" stopColor="#063A52" />
          </linearGradient>
          <linearGradient id={id('slot')} x1="80" y1="50" x2="80" y2="66" gradientUnits="userSpaceOnUse">
            <stop stopColor="#042634" />
            <stop offset="1" stopColor="#0B6A85" />
          </linearGradient>
          <radialGradient id={id('coin')} cx="0" cy="0" r="1" gradientTransform="translate(78 20) rotate(48) scale(22 22)" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FFFBE0" />
            <stop offset="0.38" stopColor="#FDE047" />
            <stop offset="0.8" stopColor="#F59E0B" />
            <stop offset="1" stopColor="#B45309" />
          </radialGradient>
          <linearGradient id={id('coin-edge')} x1="60" y1="8" x2="100" y2="38" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FCD34D" />
            <stop offset="1" stopColor="#92400E" />
          </linearGradient>
          <radialGradient id={id('eye')} cx="0" cy="0" r="1" gradientTransform="translate(56 88) rotate(60) scale(16 18)" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FFFFFF" />
            <stop offset="0.72" stopColor="#ECFEFF" />
            <stop offset="1" stopColor="#9ACAD6" />
          </radialGradient>
          <radialGradient id={id('iris')} cx="0" cy="0" r="1" gradientTransform="translate(62 92) rotate(45) scale(9 9)" gradientUnits="userSpaceOnUse">
            <stop stopColor="#155E75" />
            <stop offset="0.6" stopColor="#082F49" />
            <stop offset="1" stopColor="#021B26" />
          </radialGradient>
          <radialGradient id={id('blush')} cx="0" cy="0" r="1" gradientTransform="translate(42 107) rotate(90) scale(8 10)" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FB7185" stopOpacity="0.85" />
            <stop offset="1" stopColor="#FB7185" stopOpacity="0" />
          </radialGradient>
          <radialGradient id={id('shadow')} cx="0" cy="0" r="1" gradientTransform="translate(80 144) rotate(90) scale(8 42)" gradientUnits="userSpaceOnUse">
            <stop stopColor="#082F49" stopOpacity="0.65" />
            <stop offset="1" stopColor="#082F49" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={id('gloss')} x1="34" y1="58" x2="64" y2="94" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FFFFFF" stopOpacity="0.7" />
            <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Pulsing ground shadow */}
        <ellipse className="kanjoos-shadow" cx="80" cy="144" rx="42" ry="8" fill={`url(#${id('shadow')})`} />

        {/* Electric cyan / gold sparks and lightning bolts (muted in alert mood) */}
        {!isAlert && (
          <g className="kanjoos-sparkle">
            <path d="M14 50l3 8 8 3-8 3-3 8-3-8-8-3 8-3 3-8z" fill="#FDE047" />
            <path d="M146 44l2.5 6.5 6.5 2.5-6.5 2.5-2.5 6.5-2.5-6.5-6.5-2.5 6.5-2.5 2.5-6.5z" fill="#22D3EE" />
            <path d="M136 104l-9 6 7 1-5 9 12-8-6-1 5-4z" fill="#FDE047" />
            <path d="M22 112l8-5-5 9 7-1-10 8 4-8-6 1z" fill="#22D3EE" />
          </g>
        )}

        {/* Orbiting mini rupee coins */}
        <g className="kanjoos-orbit">
          <circle cx="24" cy="34" r="7" fill={`url(#${id('coin-edge')})`} />
          <circle cx="22" cy="32" r="6.5" fill={`url(#${id('coin')})`} stroke="#B45309" strokeWidth="1" />
          <path d="M19.5 29.5h5M22 29.5v5.5M19.5 33l2.5-2.5 2.5 2.5" stroke="#92400E" strokeWidth="1.1" strokeLinecap="round" />
          <circle cx="138" cy="80" r="6" fill={`url(#${id('coin-edge')})`} />
          <circle cx="136" cy="78" r="5.5" fill={`url(#${id('coin')})`} stroke="#B45309" strokeWidth="1" />
        </g>

        {/* Main floating 3D rupee coin with thickness edge and glint */}
        <g className="kanjoos-coin">
          <ellipse cx="83" cy="22" rx="16" ry="16.5" fill={`url(#${id('coin-edge')})`} />
          <circle cx="80" cy="19" r="16" fill={`url(#${id('coin')})`} stroke="#B45309" strokeWidth="1.6" />
          <circle cx="80" cy="19" r="11.8" stroke="#FFF7CC" strokeWidth="1.3" opacity="0.9" />
          <path d="M71 11c3-3.5 7.5-5 12-4.6" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" opacity="0.8" />
          <path d="M73.5 12.5h13M73.5 17h13M80 12.5v14.5M73.5 23l6.5-5.5 6.5 5.5" stroke="#8A4B06" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </g>

        {/* Wild, tilted body group */}
        <g className="kanjoos-bob">
          {/* Spiky 3D tuft wobbling on top */}
          <g className="kanjoos-tuft">
            <path d="M60 50l-6-22 14 12 4-24 10 22 14-14-2 26z" fill="#063A52" transform="translate(3 3)" />
            <path d="M60 50l-6-22 14 12 4-24 10 22 14-14-2 26z" fill={`url(#${id('tuft')})`} stroke="#A5F3FC" strokeOpacity="0.5" strokeWidth="1" />
          </g>

          {/* Oversized 3D ears with dark depth behind the pouch */}
          <path d="M34 64c-14-11-22-4-18 10l6 17 15-10z" fill="#063A52" />
          <path d="M31 59c-13-10-20-3-16 10l6 16 13-9z" fill={`url(#${id('ear')})`} />
          <path d="M19 63c2-3.5 5-5 8-5" stroke="#A5F3FC" strokeWidth="2.2" strokeLinecap="round" opacity="0.6" />

          <path d="M126 64c14-11 22-4 18 10l-6 17-15-10z" fill="#063A52" />
          <path d="M129 59c13-10 20-3 16 10l-6 16-13-9z" fill={`url(#${id('ear')})`} />
          <path d="M141 63c-2-3.5-5-5-8-5" stroke="#A5F3FC" strokeWidth="2.2" strokeLinecap="round" opacity="0.5" />

          {/* Bouncy extruded feet */}
          <ellipse cx="58" cy="139" rx="12" ry="5.5" fill="#042634" />
          <ellipse cx="58" cy="136" rx="11.5" ry="5" fill={`url(#${id('foot')})`} />
          <ellipse cx="102" cy="139" rx="12" ry="5.5" fill="#042634" />
          <ellipse cx="102" cy="136" rx="11.5" ry="5" fill={`url(#${id('foot')})`} />

          {/* Main rounded pocket-pouch body with 3D rim light */}
          <path
            d="M32 76c0-18 15-32 34-32h28c19 0 34 14 34 32v28c0 21-16 37-37 37H69c-21 0-37-16-37-37V76z"
            fill={`url(#${id('body')})`}
            stroke="#7DD3E8"
            strokeOpacity="0.55"
            strokeWidth="1.4"
          />
          <path
            d="M32 76c0-18 15-32 34-32h28c19 0 34 14 34 32v28c0 21-16 37-37 37H69c-21 0-37-16-37-37V76z"
            fill={`url(#${id('belly')})`}
          />
          {/* Specular gloss and lower ambient occlusion */}
          <path d="M43 74c0-11 8-19 19-19 4 0 8 1 11 3-13 5-22 14-23 29-4-3-7-8-7-13z" fill={`url(#${id('gloss')})`} />
          <path d="M44 135c20 11 52 11 72 0" stroke="#042634" strokeWidth="3" strokeLinecap="round" opacity="0.3" />

          {/* Recessed 3D coin slot with bright rim */}
          <rect x="48" y="51" width="64" height="13" rx="6.5" fill="#063A52" opacity="0.9" />
          <rect x="52" y="53.5" width="56" height="8" rx="4" fill={`url(#${id('slot')})`} />
          <path d="M54 52.5h52" stroke="#A5F3FC" strokeWidth="1.8" strokeLinecap="round" opacity="0.85" />

          {/* Deep eye sockets for extra 3D depth */}
          <ellipse cx="61" cy="95" rx="13" ry="14" fill="#063A52" opacity="0.26" />
          <ellipse cx="99" cy="95" rx="13" ry="14" fill="#063A52" opacity="0.26" />

          {/* Oversized asymmetric bulging 3D eyes with wild glints */}
          <g className="kanjoos-blink">
            <ellipse cx="61" cy="93" rx="11.5" ry="13" fill={`url(#${id('eye')})`} />
            <ellipse cx="99" cy="93" rx="10.5" ry="12" fill={`url(#${id('eye')})`} />
            <circle cx={isThinking ? 66 : 63} cy="94" r="6.2" fill={`url(#${id('iris')})`} />
            <circle cx={isThinking ? 103 : 100.5} cy="92.5" r="5.6" fill={`url(#${id('iris')})`} />
            <circle cx={isThinking ? 67.5 : 64.5} cy="91.5" r="2.3" fill="#FFFFFF" />
            <circle cx={isThinking ? 104.5 : 102} cy="90" r="2.1" fill="#FFFFFF" />
            <circle cx="60.5" cy="97" r="1" fill="#67E8F9" opacity="0.9" />
            <circle cx="98" cy="95.5" r="1" fill="#67E8F9" opacity="0.9" />
          </g>

          {/* Crazy asymmetric eyebrows */}
          <g stroke="#063A52" strokeWidth="3" strokeLinecap="round">
            {isAlert ? (
              <>
                <path d="M47 76l18 6" />
                <path d="M113 75l-18 6" />
              </>
            ) : isThinking ? (
              <>
                <path d="M47 79l16-6" />
                <path d="M94 72l18 4" />
              </>
            ) : (
              <>
                <path d="M47 75c5-7 12-9 18-4" />
                <path d="M94 70c6-5 13-4 19 3" />
              </>
            )}
          </g>

          {/* Rosy blush */}
          <ellipse cx="46" cy="110" rx="8.5" ry="5" fill={`url(#${id('blush')})`} />
          <ellipse cx="114" cy="110" rx="8.5" ry="5" fill={`url(#${id('blush')})`} />

          {/* Mischievous wide grin with tiny fangs and tongue */}
          {isAlert ? (
            <path d="M68 116c5-4 19-4 24 0" stroke="#E0F7FA" strokeWidth="3.2" strokeLinecap="round" />
          ) : isCelebrate ? (
            <g>
              <path d="M61 109c6 17 32 17 38 0z" fill="#042634" stroke="#E0F7FA" strokeWidth="1.5" />
              <path d="M66 110l4 5 4-5M86 110l4 5 4-5" fill="#FFFFFF" />
              <path d="M72 118c5 5 11 5 16 0z" fill="#FB7185" />
            </g>
          ) : (
            <g>
              <path d="M63 109c6 15 28 15 34 0z" fill="#042634" stroke="#E0F7FA" strokeWidth="1.5" />
              <path d="M68 110l4 5 4-5M84 110l4 5 4-5" fill="#FFFFFF" />
              <path d="M75 117c3 4 7 4 10 0z" fill="#FB7185" opacity="0.9" />
            </g>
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
