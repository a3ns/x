import { useId } from 'react';

interface ChromeSparkleProps {
  size?: number;
  className?: string;
  animate?: boolean;
  delay?: string;
  subtle?: boolean;
}

/**
 * Reusable Y2K metallic 4-point chrome sparkle accent SVG.
 * Uses pure inline SVG gradients (GitHub Pages compatible) and respects prefers-reduced-motion.
 * Place only on hero/header corners, modal headers, or section dividers—never inside dense data cells.
 */
export function ChromeSparkle({
  size = 16,
  className = '',
  animate = true,
  delay,
  subtle = false,
}: ChromeSparkleProps) {
  const uid = useId().replace(/:/g, '');
  const gradMain = `chrome-sparkle-main-${uid}`;
  const gradGlint = `chrome-sparkle-glint-${uid}`;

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
      } ${subtle ? 'opacity-65' : 'opacity-95'} ${className}`}
      style={delay ? { animationDelay: delay } : undefined}
    >
      <defs>
        <linearGradient id={gradMain} x1="4" y1="2" x2="28" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="32%" stopColor="#E6ECF5" />
          <stop offset="56%" stopColor="#9FB0C7" />
          <stop offset="82%" stopColor="#2B4670" />
          <stop offset="100%" stopColor="#E6ECF5" />
        </linearGradient>
        <radialGradient id={gradGlint} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.95" />
          <stop offset="45%" stopColor="#E6ECF5" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#2B4670" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Soft center bloom */}
      <circle cx="16" cy="16" r="10" fill={`url(#${gradGlint})`} />

      {/* Outer Y2K sharp 4-point chrome star */}
      <path
        d="M16 1C16.9 9.5 22.5 15.1 31 16C22.5 16.9 16.9 22.5 16 31C15.1 22.5 9.5 16.9 1 16C9.5 15.1 15.1 9.5 16 1Z"
        fill={`url(#${gradMain})`}
        stroke="#FFFFFF"
        strokeOpacity="0.55"
        strokeWidth="0.6"
      />

      {/* Crisp hairline specular facet cross */}
      <path
        d="M16 4V28M4 16H28"
        stroke="#FFFFFF"
        strokeOpacity="0.6"
        strokeWidth="0.45"
        strokeLinecap="round"
      />
    </svg>
  );
}
