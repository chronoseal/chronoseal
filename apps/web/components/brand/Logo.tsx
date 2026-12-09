import { useId } from "react";

/**
 * The mark: a sealed core inside a ring left open on its right. At the horizon the call leaves
 * through the opening, turning from signal blue to dawn amber as it goes. When animated, the core
 * breathes and the call keeps slipping out through the opening; with reduced motion it stays still.
 */
export function LogoMark({
  size = 28,
  className,
  mono = false,
  animated = true,
}: {
  size?: number;
  className?: string;
  mono?: boolean;
  animated?: boolean;
}) {
  const id = useId().replace(/:/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden className={className}>
      <defs>
        <linearGradient id={`h${id}`} x1="20" y1="0" x2="31" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#2f5bff" />
          <stop offset=".45" stopColor="#8a63f2" />
          <stop offset="1" stopColor="#ff9f1c" />
        </linearGradient>
      </defs>
      <path d="M24.6 9.8A10.5 10.5 0 1 0 24.6 22.2" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" />
      <circle cx="16" cy="16" r="3.6" fill="currentColor" className={animated ? "logo-core" : undefined} />
      <path
        d="M21 16H30"
        stroke={mono ? "currentColor" : `url(#h${id})`}
        strokeWidth="3.6"
        strokeLinecap="round"
        className={animated ? "logo-beam" : undefined}
      />
    </svg>
  );
}

export function Wordmark({ className, size = 26 }: { className?: string; size?: number }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className ?? ""}`}>
      <LogoMark size={size} />
      <span className="text-[18px] font-semibold leading-none tracking-[-0.03em] sm:text-[19px]">Chronoseal</span>
    </span>
  );
}
