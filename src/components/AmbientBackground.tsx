/**
 * Fixed, non-interactive Y2K Liquid Chrome & Midnight Steel background atmosphere:
 * - Obsidian void (#06090F) & deep steel slate (#0D1422) base canvas
 * - Animated liquid-chrome & midnight-cobalt SVG wave ribbons
 * - Subtle halftone/dot-matrix mesh overlay (~0.16 opacity)
 * - Dark radial vignette scrim so charts, tables, and forms remain high-contrast
 * - Anti-banding film noise overlay
 *
 * Pure inline SVG/CSS (zero external/root-only image paths for GitHub Pages compatibility).
 * Respects prefers-reduced-motion via CSS media rules.
 */
export function AmbientBackground() {
  return (
    <div
      className="fixed inset-0 pointer-events-none overflow-hidden"
      style={{ zIndex: -1 }}
      aria-hidden="true"
    >
      {/* Obsidian void to deep steel slate base gradient */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(130% 105% at 16% 6%, #131F36 0%, #0D1422 40%, #06090F 100%)',
        }}
      />

      {/* Midnight cobalt & brushed silver ambient steel blooms */}
      <div
        className="chrome-bloom-animate absolute -top-[18%] -left-[10%] w-[68vw] h-[68vw] max-w-[920px] max-h-[920px] rounded-full blur-[120px]"
        style={{
          background:
            'radial-gradient(circle, rgba(230, 236, 245, 0.16) 0%, rgba(43, 70, 112, 0.34) 42%, rgba(6, 9, 15, 0) 74%)',
        }}
      />
      <div
        className="chrome-bloom-animate absolute top-[26%] right-[-14%] w-[62vw] h-[62vw] max-w-[820px] max-h-[820px] rounded-full blur-[128px]"
        style={{
          background:
            'radial-gradient(circle, rgba(159, 176, 199, 0.14) 0%, rgba(43, 70, 112, 0.28) 38%, rgba(6, 9, 15, 0) 72%)',
          animationDelay: '-7s',
        }}
      />

      {/* Liquid-chrome & midnight-cobalt sculpted wave ribbons */}
      <svg
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        className="chrome-ribbon-animate absolute inset-0 w-full h-full"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient id="chromeCobaltHalo" x1="0%" y1="0%" x2="100%" y2="55%">
            <stop offset="0%" stopColor="#2B4670" stopOpacity="0.62" />
            <stop offset="40%" stopColor="#496A9C" stopOpacity="0.52" />
            <stop offset="72%" stopColor="#2B4670" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#0D1422" stopOpacity="0.08" />
          </linearGradient>

          <linearGradient id="chromeSilverRibbon" x1="0%" y1="0%" x2="100%" y2="48%">
            <stop offset="0%" stopColor="#9FB0C7" stopOpacity="0.22" />
            <stop offset="32%" stopColor="#E6ECF5" stopOpacity="0.46" />
            <stop offset="56%" stopColor="#9FB0C7" stopOpacity="0.24" />
            <stop offset="82%" stopColor="#E6ECF5" stopOpacity="0.3" />
            <stop offset="100%" stopColor="#2B4670" stopOpacity="0.06" />
          </linearGradient>

          <linearGradient id="chromeHairline" x1="0%" y1="10%" x2="100%" y2="70%">
            <stop offset="0%" stopColor="#E6ECF5" stopOpacity="0" />
            <stop offset="28%" stopColor="#E6ECF5" stopOpacity="0.42" />
            <stop offset="58%" stopColor="#9FB0C7" stopOpacity="0.22" />
            <stop offset="86%" stopColor="#E6ECF5" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#2B4670" stopOpacity="0" />
          </linearGradient>

          <filter id="chromeBlurWide" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="58" />
          </filter>
          <filter id="chromeBlurMid" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="20" />
          </filter>
        </defs>

        {/* Broad midnight-cobalt brushed metal halo */}
        <path
          d="M -140 -40 C 120 130, 220 390, 420 560 C 585 700, 695 605, 760 445 C 830 275, 1020 235, 1580 390"
          fill="none"
          stroke="url(#chromeCobaltHalo)"
          strokeWidth="220"
          strokeLinecap="round"
          filter="url(#chromeBlurWide)"
        />

        {/* Secondary liquid-chrome body ribbon */}
        <path
          d="M -80 65 C 185 180, 270 420, 445 585 C 585 715, 700 605, 765 445 C 835 280, 1030 250, 1530 385"
          fill="none"
          stroke="url(#chromeSilverRibbon)"
          strokeWidth="68"
          strokeLinecap="round"
          filter="url(#chromeBlurMid)"
        />

        {/* Crisp Y2K specular chrome hairline waves */}
        <path
          d="M -60 -10 C 165 145, 255 400, 438 568 C 580 698, 692 595, 756 442 C 824 278, 1022 248, 1520 382"
          fill="none"
          stroke="url(#chromeHairline)"
          strokeWidth="1.4"
        />
        <path
          d="M -40 120 C 195 235, 315 470, 505 630 C 645 748, 765 650, 825 495 C 895 315, 1090 295, 1560 445"
          fill="none"
          stroke="url(#chromeHairline)"
          strokeWidth="1"
          strokeOpacity="0.6"
        />
      </svg>

      {/* Halftone / dot-matrix mesh overlay (~0.16 opacity) */}
      <div className="chrome-halftone-overlay absolute inset-0" />

      {/* Dark radial vignette scrim over bright zones for crisp data/chart readability */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 90% 84% at 50% 48%, rgba(6, 9, 15, 0.36) 0%, rgba(6, 9, 15, 0.68) 64%, rgba(6, 9, 15, 0.9) 100%)',
        }}
      />

      {/* Film/noise overlay (~0.032 opacity) to prevent gradient banding */}
      <div className="chrome-noise-overlay absolute inset-0" />
    </div>
  );
}
