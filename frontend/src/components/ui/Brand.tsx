import { useId } from "react";

/** The Study's seal: an open book with ruled lines inside a teal rounded square. */
export function BrandSeal({ size = 36, className }: { size?: number; className?: string }) {
  const gradientId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={className}
      role="img"
      aria-label="The Study"
    >
      <rect width="64" height="64" rx="16" fill={`url(#${gradientId})`} />
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop stopColor="#137a70" />
          <stop offset="1" stopColor="#0a4f49" />
        </linearGradient>
      </defs>
      <path
        d="M18 46V20.5c5.2-2.4 10-2.2 14 0 4-2.2 8.8-2.4 14 0V46c-5.2-2.2-10-2-14 0-4-2-8.8-2.2-14 0Z"
        fill="#f7f1e6"
      />
      <path d="M32 20.5V46" stroke="#0e6a61" strokeWidth="2.4" strokeLinecap="round" />
      <path
        d="M22.5 27.5c2.4-.7 4.6-.7 6.5 0M22.5 32.5c2.4-.7 4.6-.7 6.5 0M35 27.5c1.9-.7 4.1-.7 6.5 0M35 32.5c1.9-.7 4.1-.7 6.5 0"
        stroke="#0e6a61"
        strokeWidth="2"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

/** Compact seal used as a decorative avatar (hidden from assistive tech). */
export function BrandSealDecorative({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} aria-hidden="true" focusable="false">
      <rect width="64" height="64" rx="18" fill="currentColor" />
      <path
        d="M18 46V20.5c5.2-2.4 10-2.2 14 0 4-2.2 8.8-2.4 14 0V46c-5.2-2.2-10-2-14 0-4-2-8.8-2.2-14 0Z"
        fill="var(--paper)"
      />
      <path d="M32 20.5V46" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex min-w-0 flex-col leading-none">
      <span className="font-display text-[1.35rem] font-semibold tracking-[-0.015em] text-ink" translate="no">
        The Study
      </span>
      {!compact ? <span className="eyebrow mt-1.5 text-[0.625rem]">AI Tutor</span> : null}
    </span>
  );
}
