import { BarChart3, Boxes, RefreshCw, Share2, ShieldCheck } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "./Logo";

const POINTS = {
  login: [
    [BarChart3, "Predict shortages before they happen"],
    [RefreshCw, "Reduce expiry wastage"],
    [Share2, "Optimise redistribution"],
    [ShieldCheck, "Strengthen healthcare readiness"],
  ],
  signup: [
    [BarChart3, "Predict & prevent medicine shortages"],
    [Boxes, "Enable intelligent procurement"],
    [Share2, "Coordinate across facilities"],
    [ShieldCheck, "Every action audited & approved"],
  ],
} as const;

export function AuthShell({ variant, children }: { variant: "login" | "signup"; children: ReactNode }) {
  const img = variant === "login" ? "/images/login-hospital-1100.webp" : "/images/signup-campus-772.webp";
  return (
    <div className="grid min-h-dvh bg-canvas lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
      <aside className="relative isolate hidden overflow-hidden bg-navy text-white lg:flex lg:flex-col lg:justify-between lg:p-12">
        <img
          src={img}
          alt=""
          aria-hidden
          className="anim-zoom absolute inset-0 -z-10 h-full w-full object-cover"
          fetchPriority="high"
        />
        <div
          aria-hidden
          className="absolute inset-0 -z-10 bg-[linear-gradient(180deg,rgb(11_38_52/0.92)_0%,rgb(11_38_52/0.72)_55%,rgb(11_38_52/0.88)_100%)]"
        />
        <Link href="/" aria-label="AUSHADHI NET home" className="anim-fade">
          <Logo dark />
        </Link>
        <div>
          <h1 className="anim-rise text-4xl leading-tight font-extrabold">
            {variant === "login" ? (
              <>
                Ensure the Right Medicines
                <br />
                at the <span className="text-teal-accent">Right Time</span>
              </>
            ) : (
              <>Join AUSHADHI NET</>
            )}
          </h1>
          {variant === "signup" && (
            <p className="anim-rise mt-3 max-w-md text-white/80" style={{ "--d": "80ms" } as React.CSSProperties}>
              Be part of a smarter, more resilient healthcare supply network.
            </p>
          )}
          <div aria-hidden className="mt-6 h-1 w-16 rounded-full bg-teal-accent" />
          <ul className="mt-8 space-y-4">
            {POINTS[variant].map(([Icon, t], i) => (
              <li
                key={t}
                className="anim-rise flex items-center gap-3"
                style={{ "--d": `${150 + i * 90}ms` } as React.CSSProperties}
              >
                <span className="grid size-10 place-items-center rounded-lg bg-white/10 text-teal-accent">
                  <Icon className="size-5" aria-hidden />
                </span>
                <span className="font-medium">{t}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-white/60">Prototype with synthetic demo data · not for clinical use</p>
      </aside>
      <main className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="page-enter w-full max-w-md">
          <Link href="/" className="mb-8 inline-block lg:hidden" aria-label="AUSHADHI NET home">
            <Logo />
          </Link>
          {children}
        </div>
      </main>
    </div>
  );
}
