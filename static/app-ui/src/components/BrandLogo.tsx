// Original CareerForge identity (not derived from any third-party mark): a forge-cell hexagon
// holding a three-step career ladder and a spark. Colour follows --brand-logo-color (#66371F in
// bright mode, white in dark mode), the same token the Noulette layout uses.

/** Emblem only. */
export function BrandMark({ size = 32, className = '' }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} fill="none" xmlns="http://www.w3.org/2000/svg" className={`brand-mark ${className}`} role="img" aria-label="CareerForge emblem" style={{ display: 'block', margin: '0 auto', flexShrink: 0 }}>
      <path d="M32 4.5 55.8 18.25v27.5L32 59.5 8.2 45.75v-27.5Z" stroke="currentColor" strokeWidth="4.5" strokeLinejoin="round" />
      <rect x="17" y="36" width="8.5" height="10" rx="1.2" fill="currentColor" />
      <rect x="27.75" y="29" width="8.5" height="17" rx="1.2" fill="currentColor" />
      <rect x="38.5" y="22" width="8.5" height="24" rx="1.2" fill="currentColor" />
      <path d="M22 26.5 30.5 19l4 3.5 7-7" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M45.5 9.5l1.6 3.4 3.4 1.6-3.4 1.6-1.6 3.4-1.6-3.4-3.4-1.6 3.4-1.6Z" fill="currentColor" />
    </svg>
  );
}

/** Wordmark only. */
export function BrandWordmark({ height = 22 }: { height?: number }) {
  return (
    <span className="brand-wordmark cf-wordmark" style={{ fontSize: height }} aria-hidden="true">
      careerforge
    </span>
  );
}

/**
 * Brand rule (as in the original layout): expanded sidebar shows ONLY the wordmark, collapsed
 * sidebar shows ONLY the emblem. Both never appear together.
 */
export function BrandLogo({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <div className={`brand-logo-container ${collapsed ? 'brand-collapsed' : 'brand-expanded'}`} id="brand-logo" aria-label="CareerForge" role="img" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', minHeight: '36px' }}>
      {collapsed ? <BrandMark size={32} /> : <BrandWordmark height={22} />}
    </div>
  );
}
