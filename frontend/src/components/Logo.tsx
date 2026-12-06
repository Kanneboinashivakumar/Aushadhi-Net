import { cx } from "./cx";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={cx("shrink-0", className)} aria-hidden>
      <path
        d="M15 4h10v11h11v10H25v11H15V25H4V15h11z"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.2"
        strokeLinejoin="round"
      />
      <circle cx="20" cy="20" r="3" fill="currentColor" />
      <path d="M20 20l6-6M20 20l-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" opacity=".7" />
    </svg>
  );
}

export function Logo({ dark = false, compact = false }: { dark?: boolean; compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark className={cx("size-9", dark ? "text-teal-accent" : "text-teal")} />
      <span className="leading-tight">
        <span className={cx("block text-[17px] font-extrabold tracking-tight", dark ? "text-white" : "text-navy")}>
          AUSHADHI NET
        </span>
        {!compact && (
          <span className={cx("block text-[11px] font-medium", dark ? "text-white/70" : "text-muted")}>
            Healthcare Supply Intelligence Network
          </span>
        )}
      </span>
    </span>
  );
}
