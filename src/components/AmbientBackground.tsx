import { useEffect, useRef } from 'react';

/**
 * Fixed, non-interactive "Ethereal Void / Neon Chromatic Glow" ambient atmosphere:
 * - Matte obsidian void (#08070B to #0D0A14) base gradient
 * - Sweeping bottom-up blurred mesh glows (blur-[120px]) in violet, magenta, hot pink, and warm solar core
 * - Flowing animated SVG chromatic light trails ("soul aura" radiating gently)
 * - Subtle GPU-accelerated desktop cursor spotlight glow (disabled on touch & prefers-reduced-motion)
 * - Measured dark vignette scrim so charts, tables, and dense text stay effortlessly legible
 * - Fixed full-screen analog film grain/noise overlay (opacity: 0.04)
 */
export function AmbientBackground() {
  const cursorGlowRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = cursorGlowRef.current;
    if (!el || typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (window.matchMedia('(pointer: coarse)').matches) return;

    let rafId = 0;
    let targetX = window.innerWidth * 0.5;
    let targetY = window.innerHeight * 0.45;
    let currentX = targetX;
    let currentY = targetY;
    let visible = false;

    const tick = () => {
      currentX += (targetX - currentX) * 0.12;
      currentY += (targetY - currentY) * 0.12;
      el.style.transform = `translate3d(${currentX - 300}px, ${currentY - 300}px, 0)`;
      if (Math.abs(targetX - currentX) > 0.3 || Math.abs(targetY - currentY) > 0.3) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      targetX = e.clientX;
      targetY = e.clientY;
      if (!visible) {
        visible = true;
        el.style.opacity = '1';
      }
      if (!rafId) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onLeave = () => {
      visible = false;
      el.style.opacity = '0';
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerleave', onLeave);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  return (
    <div
      className="fixed inset-0 pointer-events-none overflow-hidden"
      style={{ zIndex: -1 }}
      aria-hidden="true"
    >
      {/* Deep matte obsidian void to atmospheric violet-black canvas */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(125% 110% at 50% 0%, #140E22 0%, #0D0A14 44%, #08070B 100%)',
        }}
      />

      {/* Top/Hero downward soul aura beam */}
      <div
        className="void-bloom-animate absolute -top-[28%] left-1/2 -translate-x-1/2 w-[90vw] max-w-[1180px] h-[52vh] max-h-[560px] rounded-full blur-[120px]"
        style={{
          background:
            'radial-gradient(ellipse at 50% 35%, rgba(255, 158, 68, 0.16) 0%, rgba(217, 70, 239, 0.24) 36%, rgba(124, 58, 237, 0.22) 64%, rgba(8, 7, 11, 0) 80%)',
        }}
      />

      {/* Sweeping upward chromatic mesh glows rising from bottom viewport edge */}
      <div
        className="void-bloom-animate absolute -bottom-[24%] left-[-10%] w-[64vw] h-[64vw] max-w-[880px] max-h-[880px] rounded-full blur-[120px]"
        style={{
          background:
            'radial-gradient(circle, rgba(124, 58, 237, 0.42) 0%, rgba(157, 78, 221, 0.24) 44%, rgba(8, 7, 11, 0) 76%)',
          animationDelay: '-4s',
        }}
      />
      <div
        className="void-bloom-animate absolute -bottom-[28%] left-1/2 -translate-x-1/2 w-[62vw] h-[52vw] max-w-[820px] max-h-[680px] rounded-full blur-[120px]"
        style={{
          background:
            'radial-gradient(circle, rgba(255, 229, 180, 0.16) 0%, rgba(255, 158, 68, 0.28) 28%, rgba(217, 70, 239, 0.34) 56%, rgba(8, 7, 11, 0) 78%)',
          animationDelay: '-9s',
        }}
      />
      <div
        className="void-bloom-animate absolute -bottom-[22%] right-[-10%] w-[58vw] h-[58vw] max-w-[800px] max-h-[800px] rounded-full blur-[120px]"
        style={{
          background:
            'radial-gradient(circle, rgba(255, 42, 133, 0.34) 0%, rgba(217, 70, 239, 0.22) 45%, rgba(8, 7, 11, 0) 76%)',
          animationDelay: '-13s',
        }}
      />

      {/* Animated SVG flowing light trails radiating across the dark void */}
      <svg
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        className="void-aura-beam absolute inset-0 w-full h-full"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient id="voidVioletTrail" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#7C3AED" stopOpacity="0.45" />
            <stop offset="40%" stopColor="#D946EF" stopOpacity="0.36" />
            <stop offset="72%" stopColor="#FF9E44" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#FFE5B4" stopOpacity="0.06" />
          </linearGradient>

          <linearGradient id="voidMagentaArc" x1="100%" y1="100%" x2="0%" y2="10%">
            <stop offset="0%" stopColor="#FF2A85" stopOpacity="0.36" />
            <stop offset="42%" stopColor="#9D4EDD" stopOpacity="0.28" />
            <stop offset="78%" stopColor="#D946EF" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#7C3AED" stopOpacity="0" />
          </linearGradient>

          <linearGradient id="voidHairlineTrail" x1="0%" y1="90%" x2="100%" y2="15%">
            <stop offset="0%" stopColor="#7C3AED" stopOpacity="0" />
            <stop offset="28%" stopColor="#D946EF" stopOpacity="0.34" />
            <stop offset="56%" stopColor="#FF9E44" stopOpacity="0.32" />
            <stop offset="82%" stopColor="#FFE5B4" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#D946EF" stopOpacity="0" />
          </linearGradient>

          <filter id="voidBlurWide" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="56" />
          </filter>
          <filter id="voidBlurMid" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="22" />
          </filter>
        </defs>

        <path
          d="M -160 880 C 120 680, 320 420, 620 480 C 860 528, 1040 240, 1580 120"
          fill="none"
          stroke="url(#voidVioletTrail)"
          strokeWidth="190"
          strokeLinecap="round"
          filter="url(#voidBlurWide)"
        />
        <path
          d="M 1600 900 C 1260 660, 1040 520, 740 590 C 460 656, 280 340, -120 180"
          fill="none"
          stroke="url(#voidMagentaArc)"
          strokeWidth="140"
          strokeLinecap="round"
          filter="url(#voidBlurWide)"
        />
        <path
          d="M -80 860 C 200 660, 400 440, 690 500 C 920 550, 1110 260, 1520 140"
          fill="none"
          stroke="url(#voidHairlineTrail)"
          strokeWidth="44"
          strokeLinecap="round"
          filter="url(#voidBlurMid)"
        />
        <path
          d="M -60 820 C 210 640, 400 430, 680 488 C 910 536, 1100 250, 1500 130"
          fill="none"
          stroke="url(#voidHairlineTrail)"
          strokeWidth="1.2"
        />
      </svg>

      {/* Interactive GPU-accelerated desktop cursor spotlight */}
      <div
        ref={cursorGlowRef}
        className="hidden md:block absolute top-0 left-0 w-[600px] h-[600px] rounded-full transition-opacity duration-500"
        style={{
          opacity: 0,
          background:
            'radial-gradient(circle, rgba(217, 70, 239, 0.12) 0%, rgba(124, 58, 237, 0.07) 38%, rgba(8, 7, 11, 0) 72%)',
          willChange: 'transform, opacity',
        }}
      />

      {/* Contrast vignette scrim so charts, tables, and code stay razor legible */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 92% 86% at 50% 44%, rgba(8, 7, 11, 0.42) 0%, rgba(8, 7, 11, 0.72) 66%, rgba(8, 7, 11, 0.9) 100%)',
        }}
      />

      {/* Full-screen analog film grain / noise overlay (opacity: 0.04) */}
      <div className="void-film-grain absolute inset-0" />
    </div>
  );
}
