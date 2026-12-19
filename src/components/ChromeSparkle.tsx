import { useId } from 'react';

interface ChromeSparkleProps {
  size?: number;
  className?: string;
  animate?: boolean;
  delay?: string;
  subtle?: boolean;
}

/**
 * Luminous chromatic 4-point accent star SVG tuned to Ethereal Void (solar core -> magenta -> violet).
 * Uses pure inline SVG gradients and respects prefers-reduced-motion.
 */
export function ChromeSparkle({
  size = 16,
  className = '',
  animate = true,
  delay,
  subtle = false,
}: ChromeSparkleProps) {
  const uid = useId().replace(/:/g, '');
  const gradMain = `void-sparkle-main-${uid}`;
  const gradGlint = `void-sparkle-glint-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`pointer-events-none shrink-0 select-none ${
        animate ? 'chrome-sparkle-float' : ''
      } ${subtle ? 'opacity-70' : 'opacity-95'} ${className}`}
      style={delay ? { animationDelay: delay } : undefined}
    >
      <defs>
        <linearGradient id={gradMain} x1="4" y1="2" x2="28" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="28%" stopColor="#FFE5B4" />
          <stop offset="56%" stopColor="#FF9E44" />
          <stop offset="82%" stopColor="#D946EF" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
        <radialGradient id={gradGlint} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFE5B4" stopOpacity="0.95" />
          <stop offset="45%" stopColor="#D946EF" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#7C3AED" stopOpacity="0" />
        </radialGradient>
      </defs>

      <circle cx="16" cy="16" r="10" fill={`url(#${gradGlint})`} />

      <path
        d="M16 1C16.9 9.5 22.5 15.1 31 16C22.5 16.9 16.9 22.5 16 31C15.1 22.5 9.5 16.9 1 16C9.5 15.1 15.1 9.5 16 1Z"
        fill={`url(#${gradMain})`}
        stroke="#FFFFFF"
        strokeOpacity="0.58"
        strokeWidth="0.6"
      />

      <path
        d="M16 4V28M4 16H28"
        stroke="#FFF8ED"
        strokeOpacity="0.65"
        strokeWidth="0.45"
        strokeLinecap="round"
      />
    </svg>
  );
}
