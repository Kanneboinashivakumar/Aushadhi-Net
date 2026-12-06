"use client";

import { AlertTriangle, CheckCircle2, Info, Loader2, RefreshCw, X } from "lucide-react";
import { forwardRef, useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { FacilityStatus, Risk } from "@/lib/api";
import { cx } from "./cx";

export { cx };

type Variant = "primary" | "secondary" | "ghost" | "danger";
const variants: Record<Variant, string> = {
  primary: "bg-teal text-white hover:bg-teal-dark shadow-sm",
  secondary: "bg-white text-ink border border-line hover:border-teal/50 hover:bg-teal-soft/40",
  ghost: "text-ink hover:bg-teal-soft/60",
  danger: "bg-white text-danger border border-danger/40 hover:bg-danger-soft",
};

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean; size?: "sm" | "md" }
>(function Button({ variant = "primary", loading, size = "md", className, children, disabled, ...rest }, ref) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-[background-color,border-color,box-shadow,transform] duration-200 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-55",
        size === "sm" ? "h-8 px-3 text-[13px]" : "h-10 px-4 text-sm",
        variants[variant],
        className,
      )}
      {...rest}
    >
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
});

export function Card({
  title,
  icon,
  action,
  children,
  className,
  bodyClass,
  subtitle,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClass?: string;
}) {
  return (
    <section className={cx("rounded-[--radius-card] border border-line bg-white", className)}>
      {(title || action) && (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/70 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {icon && <span className="text-teal [&>svg]:size-[18px]">{icon}</span>}
            <div className="min-w-0">
              <h2 className="text-[15px] leading-tight font-semibold">{title}</h2>
              {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
            </div>
          </div>
          {action}
        </div>
      )}
      <div className={cx("p-5", bodyClass)}>{children}</div>
    </section>
  );
}

const riskStyle: Record<string, string> = {
  critical: "bg-danger text-white",
  high: "bg-danger-soft text-danger",
  medium: "bg-warning-soft text-warning",
  low: "bg-success-soft text-success",
  unknown: "bg-slate-100 text-muted",
};
const riskLabel: Record<string, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "OK",
  unknown: "No demand data",
};

/** Text + colour; never colour alone. */
export function RiskBadge({ risk }: { risk: Risk | string }) {
  return (
    <span className={cx("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold", riskStyle[risk])}>
      {riskLabel[risk] ?? risk}
    </span>
  );
}

const statusStyle: Record<FacilityStatus, [string, string]> = {
  healthy: ["bg-success", "Healthy"],
  moderate: ["bg-warning", "Moderate"],
  at_risk: ["bg-danger", "At risk"],
};
export const statusColor: Record<FacilityStatus, string> = {
  healthy: "#168a68",
  moderate: "#d99a27",
  at_risk: "#d94848",
};

export function StatusPill({ status }: { status: FacilityStatus }) {
  const [dot, label] = statusStyle[status];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium">
      <span className={cx("size-2 rounded-full", dot)} aria-hidden />
      {label}
    </span>
  );
}

export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "teal" | "warn" | "danger" | "ok";
}) {
  const t = {
    neutral: "bg-slate-100 text-muted",
    teal: "bg-teal-soft text-teal",
    warn: "bg-warning-soft text-warning",
    danger: "bg-danger-soft text-danger",
    ok: "bg-success-soft text-success",
  }[tone];
  return (
    <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold", t)}>
      {children}
    </span>
  );
}

export function DemoTag({ children = "Synthetic demo data" }: { children?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-dashed border-teal/40 bg-teal-soft/50 px-2 py-0.5 text-[11px] font-medium text-teal">
      {children}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("skeleton", className)} aria-hidden />;
}

export function Loading({ rows = 4, label = "Loading" }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-2.5">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-9 w-full" />
      ))}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const msg = error instanceof Error ? error.message : "Something went wrong";
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 rounded-lg border border-danger/30 bg-danger-soft/50 p-4 text-sm"
    >
      <div className="flex items-center gap-2 font-medium text-danger">
        <AlertTriangle className="size-4" aria-hidden /> {msg}
      </div>
      {onRetry && (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          <RefreshCw className="size-3.5" aria-hidden /> Retry
        </Button>
      )}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line px-4 py-8 text-center">
      <CheckCircle2 className="size-6 text-teal/70" aria-hidden />
      <p className="text-sm font-medium">{title}</p>
      {children && <p className="max-w-sm text-xs text-muted">{children}</p>}
    </div>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "danger" | "ok"; children: ReactNode }) {
  const s = {
    info: ["bg-teal-soft/60 text-ink border-teal/20", Info],
    warn: ["bg-warning-soft text-ink border-warning/30", AlertTriangle],
    danger: ["bg-danger-soft text-ink border-danger/30", AlertTriangle],
    ok: ["bg-success-soft text-ink border-success/30", CheckCircle2],
  }[tone] as [string, typeof Info];
  const Icon = s[1];
  return (
    <div className={cx("flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-[13px]", s[0])}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function PageHeader({
  crumb,
  title,
  description,
  actions,
}: {
  crumb: string;
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="text-xs font-medium text-muted">
          {crumb} <span aria-hidden>›</span> <span className="text-ink">{title}</span>
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">{title}</h1>
        <p className="mt-1 text-sm text-muted">{description}</p>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({
  label,
  value,
  hint,
  icon,
  tone = "teal",
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  tone?: "teal" | "danger" | "warn" | "ok";
}) {
  const t = {
    teal: "bg-teal-soft text-teal",
    danger: "bg-danger-soft text-danger",
    warn: "bg-warning-soft text-warning",
    ok: "bg-success-soft text-success",
  }[tone];
  return (
    <div className="flex items-center gap-3.5 rounded-[--radius-card] border border-line bg-white px-4 py-3.5 transition-shadow duration-200 hover:shadow-[0_4px_16px_-8px_rgb(11_38_52/0.25)]">
      {icon && (
        <div className={cx("grid size-11 shrink-0 place-items-center rounded-xl [&>svg]:size-5", t)}>{icon}</div>
      )}
      <div className="min-w-0">
        <div className="text-2xl leading-tight font-bold tabular-nums">{value}</div>
        <div className="text-[13px] font-medium">{label}</div>
        {hint && <div className="truncate text-xs text-muted">{hint}</div>}
      </div>
    </div>
  );
}

export function Field({
  label,
  htmlFor,
  error,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  error?: string | null;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={htmlFor} className="block text-[13px] font-semibold">
        {label}
      </label>
      {children}
      {hint && !error && <p className="text-xs text-muted">{hint}</p>}
      {error && (
        <p id={`${htmlFor}-error`} className="text-xs font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export const inputCls =
  "h-10 w-full rounded-lg border border-line bg-white px-3 text-sm outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-slate-500 focus:border-teal focus:ring-2 focus:ring-teal/20 aria-[invalid=true]:border-danger";

export function Select({
  label,
  value,
  onChange,
  options,
  id,
  className,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  id: string;
  className?: string;
}) {
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-xs font-semibold text-muted">
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: { id: T; label: string; count?: number }[];
  value: T;
  onChange: (t: T) => void;
  label: string;
}) {
  // WAI-ARIA tabs pattern: one tab stop; arrow keys, Home and End move the selection.
  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const i = tabs.findIndex((t) => t.id === value);
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const target = tabs[(next + tabs.length) % tabs.length];
    onChange(target.id);
    e.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-tab="${target.id}"]`)?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          data-tab={t.id}
          aria-selected={value === t.id}
          tabIndex={value === t.id ? 0 : -1}
          onKeyDown={onKeyDown}
          onClick={() => onChange(t.id)}
          className={cx(
            "relative px-3.5 py-2.5 text-sm font-medium whitespace-nowrap transition-colors duration-200",
            value === t.id ? "text-teal" : "text-muted hover:text-ink",
          )}
        >
          {t.label}
          {t.count !== undefined && (
            <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 text-[11px]">{t.count}</span>
          )}
          <span
            aria-hidden
            className={cx(
              "absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-teal transition-transform duration-200",
              value === t.id ? "scale-x-100" : "scale-x-0",
            )}
          />
        </button>
      ))}
    </div>
  );
}

/** Native <dialog>: built-in focus trap, Esc to close, inert background. */
export function Dialog({
  open,
  onClose,
  title,
  children,
  variant = "drawer",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  variant?: "drawer" | "modal";
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  // Pointer convenience: clicking the backdrop closes. Keyboard users have Esc (native) and the Close button.
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const onBackdrop = (e: MouseEvent) => e.target === d && onClose();
    d.addEventListener("click", onBackdrop);
    return () => d.removeEventListener("click", onBackdrop);
  }, [onClose]);
  return (
    <dialog ref={ref} className={variant} onClose={onClose} aria-labelledby={titleId}>
      {open && (
        <div className="flex h-full flex-col bg-white">
          <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
            <h2 id={titleId} className="text-base font-semibold">
              {title}
            </h2>
            <button onClick={onClose} className="rounded-md p-1.5 text-muted hover:bg-slate-100" aria-label="Close">
              <X className="size-4" aria-hidden />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-5">{children}</div>
        </div>
      )}
    </dialog>
  );
}

export function ConfidenceMeter({ score, reasons }: { score: number; reasons?: string[] }) {
  const tone = score >= 80 ? "bg-success" : score >= 60 ? "bg-warning" : "bg-danger";
  return (
    <div className="min-w-[88px]" title={reasons?.length ? reasons.join(", ") : "No data-quality issues"}>
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold tabular-nums">{score}</span>
        <span className="text-muted">/100</span>
      </div>
      <div
        className="mt-1 h-1.5 rounded-full bg-slate-100"
        role="meter"
        aria-valuenow={score}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Data confidence"
      >
        <div
          className={cx("h-full rounded-full transition-[width] duration-500", tone)}
          style={{ width: `${score}%` }}
        />
      </div>
    </div>
  );
}

export const REASON_TEXT: Record<string, string> = {
  STALE_COUNT: "Physical count is stale",
  NO_PHYSICAL_COUNT: "No physical count recorded",
  RECONCILIATION_VARIANCE: "Count differs from ledger",
  DUPLICATE_TRANSACTION: "Duplicate ledger entry",
  UNEXPLAINED_ADJUSTMENT: "Adjustment without reason",
  MISSING_REFERENCE: "Transfer without reference",
  NEGATIVE_RUNNING_BALANCE: "Ledger went negative",
  LEDGER_MISMATCH: "Ledger ≠ batch balances",
};
