import {
  Activity,
  ArrowRight,
  ArrowRightLeft,
  BarChart3,
  Boxes,
  BrainCircuit,
  CalendarClock,
  Database,
  FileCheck2,
  Hospital,
  Network,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { Logo } from "@/components/Logo";
import { ActiveSectionNav, ScrollProgress, ScrollReveal, StickyHeader } from "@/components/ScrollFx";

const NAV = [
  { id: "home", label: "Home" },
  { id: "solution", label: "Solution" },
  { id: "features", label: "Features" },
  { id: "how-it-works", label: "How It Works" },
  { id: "impact", label: "Impact" },
  { id: "resources", label: "Resources" },
];

const FEATURES = [
  {
    icon: BarChart3,
    title: "Predictive Stockout Intelligence",
    text: "Forecast demand with held-out evaluation and flag shortages before they happen.",
  },
  {
    icon: CalendarClock,
    title: "Medicine Expiry Intelligence",
    text: "Batch-level expiry tracking with FEFO issue order to cut wastage.",
  },
  {
    icon: ArrowRightLeft,
    title: "Smart Redistribution",
    text: "Constraint-checked transfers that never take a donor below its safety floor.",
  },
  {
    icon: ShoppingCart,
    title: "Intelligent Procurement",
    text: "Reorder plans using lead times, open orders, MOQs and supplier reliability.",
  },
  {
    icon: Boxes,
    title: "Crisis Digital Twin",
    text: "Simulate surges, supplier failure or recalls and compare response strategies.",
  },
  {
    icon: ShieldCheck,
    title: "Inventory Truth Engine",
    text: "Reconcile counts against the ledger and score how far the data can be trusted.",
  },
  {
    icon: Network,
    title: "Live Network Operations",
    text: "A real map of facility status and transfers, updated from backend events.",
  },
  {
    icon: Sparkles,
    title: "Explainable Decisions",
    text: "Every recommendation cites the records and formulas behind it. Humans approve.",
  },
];

const STEPS = [
  { icon: Database, title: "Connect", text: "Batches, stock ledger, consumption and facility data." },
  { icon: FileCheck2, title: "Verify", text: "Reconcile counts and score data confidence." },
  {
    icon: BrainCircuit,
    title: "Predict & Optimise",
    text: "Forecast risk, then match surplus to need under hard constraints.",
  },
  { icon: ShieldCheck, title: "Approve & Track", text: "Authorised staff approve; transfers are tracked and audited." },
];

const FAQ = [
  [
    "Is the data real?",
    "No. The demo network uses clearly labelled synthetic data for 10 facilities in Telangana. No patient data is stored — only facility-level stock and aggregate demand.",
  ],
  [
    "Does the AI approve transfers?",
    "Never. The backend computes every quantity; optional AI only explains verified results. Transfers and purchase orders require an authorised human approval and are written to the audit log.",
  ],
  [
    "How accurate are the forecasts?",
    "Accuracy is measured, not claimed: each forecast reports MAE, WAPE and bias on a 14-day chronological hold-out. You can inspect these on the Predictions page.",
  ],
  [
    "What happens when inventory data is unreliable?",
    "The Inventory Truth Engine lowers the confidence score with explicit reasons (stale count, ledger mismatch, duplicates). Low-confidence positions require physical verification before a transfer is approved.",
  ],
];

export default function Landing() {
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-lg focus:bg-white focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <ScrollProgress />
      <ScrollReveal />
      <StickyHeader>
        <div className="mx-auto flex h-[68px] max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/" aria-label="AUSHADHI NET home">
            <Logo />
          </Link>
          <ActiveSectionNav items={NAV} />
          <div className="flex items-center gap-2">
            <Link
              href="/login"
              className="rounded-lg border border-line px-4 py-2 text-sm font-medium transition-colors hover:border-teal hover:text-teal"
            >
              Login
            </Link>
            <Link
              href="/signup"
              className="hidden items-center gap-1.5 rounded-lg bg-navy px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-navy-3 sm:inline-flex"
            >
              Get Started <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
        </div>
      </StickyHeader>

      <main id="main">
        {/* ---------------- Hero ---------------- */}
        <section id="home" className="relative isolate overflow-hidden bg-navy text-white">
          <picture>
            <source media="(max-width: 960px)" srcSet="/images/hero-pharmacist-960.webp" />
            <img
              src="/images/hero-pharmacist-1920.webp"
              alt="Pharmacist checking medicine stock on a tablet in a hospital pharmacy"
              className="anim-zoom absolute inset-0 -z-10 h-full w-full object-cover object-[70%_center]"
              fetchPriority="high"
              width={1920}
              height={819}
            />
          </picture>
          <div
            aria-hidden
            className="absolute inset-0 -z-10 bg-[linear-gradient(90deg,rgb(11_38_52/0.94)_0%,rgb(11_38_52/0.82)_42%,rgb(11_38_52/0.25)_75%,rgb(11_38_52/0.1)_100%)]"
          />
          <div className="mx-auto grid max-w-7xl gap-10 px-4 pt-16 pb-28 sm:px-6 lg:grid-cols-[1.25fr_1fr] lg:pt-20 lg:pb-36">
            <div>
              <p
                className="anim-rise inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-sm font-medium"
                style={{ "--d": "0ms" } as React.CSSProperties}
              >
                <Activity className="size-4 text-teal-accent" aria-hidden /> Healthcare supply intelligence
              </p>
              <h1
                className="anim-rise mt-6 text-4xl leading-[1.08] font-extrabold tracking-tight sm:text-5xl lg:text-[3.4rem]"
                style={{ "--d": "90ms" } as React.CSSProperties}
              >
                Predict Medicine Shortages.
                <br />
                Prevent Stockouts.
                <br />
                <span className="text-teal-accent">Protect Patient Care.</span>
              </h1>
              <p
                className="anim-rise mt-6 max-w-xl text-lg text-white/85"
                style={{ "--d": "180ms" } as React.CSSProperties}
              >
                One platform to verify inventory, forecast risk, redistribute surplus and plan procurement — so the
                right medicines are at the right facility at the right time.
              </p>
              <div className="anim-rise mt-8 flex flex-wrap gap-3" style={{ "--d": "270ms" } as React.CSSProperties}>
                <Link
                  href="/login?demo=1"
                  className="group inline-flex items-center gap-2 rounded-lg bg-teal-accent px-6 py-3 font-semibold text-navy transition-[background-color,transform] duration-200 hover:bg-[#3fd0bd] active:scale-[0.98]"
                >
                  Explore live demo{" "}
                  <ArrowRight
                    className="size-4 transition-transform duration-200 group-hover:translate-x-1"
                    aria-hidden
                  />
                </Link>
                <a
                  href="#how-it-works"
                  className="inline-flex items-center gap-2 rounded-lg border border-white/50 px-6 py-3 font-semibold transition-colors hover:bg-white/10"
                >
                  See how it works
                </a>
              </div>
            </div>
            <div className="relative hidden lg:block" aria-label="Illustrative product signals" role="img">
              {[
                {
                  t: "Stockout risk",
                  b: "High",
                  tone: "bg-danger",
                  line1: "Usable stock < lead-time demand",
                  line2: "Shown with days of stock",
                },
                {
                  t: "Redistribution",
                  b: "Constraint-checked",
                  tone: "bg-success",
                  line1: "Donor stays above safety floor",
                  line2: "Human approval required",
                },
                {
                  t: "Expiry alert",
                  b: "FEFO",
                  tone: "bg-warning",
                  line1: "Batches expiring within horizon",
                  line2: "Issued earliest-first",
                },
              ].map((c, i) => (
                <div
                  key={c.t}
                  className="anim-float mr-auto mb-4 w-[300px] rounded-xl border border-teal-accent/40 bg-navy/70 p-4 backdrop-blur-sm"
                  style={{ "--d": `${400 + i * 160}ms`, marginLeft: i === 1 ? 40 : 0 } as React.CSSProperties}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{c.t}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold text-white ${c.tone}`}>
                      {c.b}
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm text-white/85">{c.line1}</p>
                  <p className="text-xs text-white/60">{c.line2}</p>
                </div>
              ))}
              <p className="w-[340px] text-center text-[11px] text-white/55">
                Illustrative signals — live values appear in the demo
              </p>
            </div>
          </div>
        </section>

        {/* ---------------- Stats strip ---------------- */}
        <div className="relative z-10 mx-auto -mt-14 max-w-6xl px-4 sm:px-6">
          <div
            className="reveal grid grid-cols-2 gap-y-4 rounded-2xl border border-line bg-white px-4 py-5 shadow-[0_18px_40px_-24px_rgb(11_38_52/0.45)] md:grid-cols-5"
            data-dir="zoom"
          >
            {[
              [Hospital, "10", "Demo facilities"],
              [Boxes, "30", "Essential medicines"],
              [ShieldCheck, "Batch-level", "Inventory truth"],
              [Network, "Event-driven", "Live network map"],
              [Zap, "Human-approved", "Every transfer & PO"],
            ].map(([Icon, v, l], i) => {
              const I = Icon as typeof Hospital;
              return (
                <div
                  key={l as string}
                  className={`flex items-center gap-3 px-3 ${i ? "md:border-l md:border-line" : ""}`}
                >
                  <I className="size-8 shrink-0 text-teal" strokeWidth={1.6} aria-hidden />
                  <div>
                    <div className="leading-tight font-bold">{v as string}</div>
                    <div className="text-xs text-muted">{l as string}</div>
                  </div>
                </div>
              );
            })}
          </div>
          <p className="mt-2 text-center text-[11px] text-muted">
            Demo network uses synthetic data for Telangana districts.
          </p>
        </div>

        {/* ---------------- Solution ---------------- */}
        <section id="solution" className="mx-auto max-w-7xl scroll-mt-20 px-4 pt-20 sm:px-6">
          <div className="reveal mx-auto max-w-3xl text-center">
            <div className="mx-auto mb-4 h-1 w-12 rounded-full bg-teal-accent" aria-hidden />
            <h2 className="text-3xl font-bold tracking-tight">
              A Complete Intelligence Layer for Healthcare Supply Chains
            </h2>
            <p className="mt-3 text-muted">
              Essential medicines run out at one facility while they expire unused at another. AUSHADHI NET connects
              stock, consumption, expiry and lead times across the network — and checks whether the data can be trusted
              before acting on it.
            </p>
          </div>
        </section>

        {/* ---------------- Features ---------------- */}
        <section id="features" className="mx-auto max-w-7xl scroll-mt-20 px-4 py-14 sm:px-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map((f, i) => (
              <article
                key={f.title}
                className="reveal group rounded-xl border border-line bg-white p-5 transition-[box-shadow,transform,border-color] duration-300 hover:-translate-y-1 hover:border-teal/40 hover:shadow-[0_16px_32px_-20px_rgb(11_38_52/0.4)]"
                style={{ "--d": `${(i % 4) * 80}ms` } as React.CSSProperties}
              >
                <div className="grid size-11 place-items-center rounded-xl bg-teal-soft text-teal transition-colors duration-300 group-hover:bg-teal group-hover:text-white">
                  <f.icon className="size-5" aria-hidden />
                </div>
                <h3 className="mt-4 font-semibold">{f.title}</h3>
                <p className="mt-1.5 text-sm text-muted">{f.text}</p>
              </article>
            ))}
          </div>
        </section>

        {/* ---------------- How it works ---------------- */}
        <section id="how-it-works" className="scroll-mt-20 bg-white py-20">
          <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 sm:px-6 lg:grid-cols-[0.9fr_1.1fr]">
            <div className="reveal relative min-h-[320px] overflow-hidden rounded-2xl lg:self-stretch" data-dir="left">
              <img
                src="/images/pharmacist-inventory-1100.webp"
                srcSet="/images/pharmacist-inventory-640.webp 640w, /images/pharmacist-inventory-1100.webp 1100w"
                sizes="(max-width: 1024px) 100vw, 45vw"
                alt="Pharmacist updating inventory on a laptop beside medicine shelves"
                loading="lazy"
                width={1100}
                height={498}
                className="absolute inset-0 h-full w-full object-cover object-[62%_center]"
              />
              <div className="absolute bottom-4 left-4 rounded-xl border border-teal-accent/40 bg-navy/85 px-4 py-3 text-white backdrop-blur-sm">
                <p className="text-xs text-white/70">Core loop</p>
                <p className="text-sm font-semibold">Collect → Verify → Predict → Optimise → Approve → Track</p>
              </div>
            </div>
            <div>
              <span className="reveal inline-block rounded-full bg-teal-soft px-3 py-1 text-sm font-semibold text-teal">
                How It Works
              </span>
              <h2
                className="reveal mt-3 text-3xl font-bold tracking-tight"
                style={{ "--d": "60ms" } as React.CSSProperties}
              >
                From Data to Action in 4 Steps
              </h2>
              <p className="reveal mt-2 text-muted" style={{ "--d": "120ms" } as React.CSSProperties}>
                Turn facility data into explainable, human-approved supply decisions.
              </p>
              <ol className="mt-8 grid gap-4 sm:grid-cols-2">
                {STEPS.map((s, i) => (
                  <li
                    key={s.title}
                    className="reveal relative rounded-xl border border-line bg-canvas p-5"
                    style={{ "--d": `${150 + i * 110}ms` } as React.CSSProperties}
                  >
                    <div className="flex items-center gap-3">
                      <span className="grid size-9 place-items-center rounded-full bg-teal text-sm font-bold text-white">
                        {i + 1}
                      </span>
                      <s.icon className="size-5 text-teal" aria-hidden />
                    </div>
                    <h3 className="mt-3 font-semibold">{s.title}</h3>
                    <p className="mt-1 text-sm text-muted">{s.text}</p>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* ---------------- Impact (honest) ---------------- */}
        <section
          id="impact"
          className="relative scroll-mt-20 overflow-hidden bg-[linear-gradient(180deg,#eef6f6,#f6f8f9)] py-20"
        >
          <img
            src="/images/vaccine-vials-556.webp"
            alt=""
            aria-hidden
            loading="lazy"
            width={556}
            height={941}
            className="pointer-events-none absolute top-0 -right-10 hidden h-full w-auto [mask-image:linear-gradient(90deg,transparent,black_60%)] object-cover opacity-40 lg:block"
          />
          <div className="relative mx-auto grid max-w-7xl gap-10 px-4 sm:px-6 lg:grid-cols-[0.8fr_1.2fr]">
            <div className="reveal">
              <span className="inline-block rounded-full bg-teal-soft px-3 py-1 text-sm font-semibold text-teal">
                Impact
              </span>
              <h2 className="mt-3 text-3xl font-bold tracking-tight">Measured, Not Claimed</h2>
              <p className="mt-3 text-muted">
                We don’t print headline percentages. Every outcome number in AUSHADHI NET is computed from the running
                dataset or from a reproducible simulation — and labelled as such.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:mr-48">
              {[
                [
                  "Fill rate & shortage units",
                  "Compared across baseline, no-action and optimised response in the Crisis Simulator (Monte Carlo, seeded).",
                ],
                ["Forecast error", "MAE, WAPE and bias on a 14-day chronological hold-out for every forecast run."],
                [
                  "Expiry exposure",
                  "Usable units expiring inside the horizon, from batch records — FEFO applied on issue.",
                ],
                ["Transfer fulfilment", "Received ÷ approved quantity for completed transfers, from the audit trail."],
              ].map(([t, d], i) => (
                <div
                  key={t}
                  className="reveal rounded-xl border border-line bg-white/90 p-5"
                  style={{ "--d": `${i * 90}ms` } as React.CSSProperties}
                >
                  <h3 className="font-semibold text-teal">{t}</h3>
                  <p className="mt-1.5 text-sm text-muted">{d}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ---------------- Resources / FAQ ---------------- */}
        <section id="resources" className="mx-auto max-w-4xl scroll-mt-20 px-4 py-20 sm:px-6">
          <h2 className="reveal text-center text-3xl font-bold tracking-tight">Resources & FAQ</h2>
          <div className="mt-8 space-y-3">
            {FAQ.map(([q, a], i) => (
              <details
                key={q}
                className="reveal group rounded-xl border border-line bg-white p-5 open:shadow-sm"
                style={{ "--d": `${i * 70}ms` } as React.CSSProperties}
              >
                <summary className="flex cursor-pointer list-none items-center justify-between font-semibold">
                  {q}
                  <span aria-hidden className="text-teal transition-transform duration-200 group-open:rotate-45">
                    +
                  </span>
                </summary>
                <p className="mt-3 text-sm text-muted">{a}</p>
              </details>
            ))}
          </div>
          <p className="reveal mt-6 text-center text-sm text-muted">
            Developers: the API is documented with OpenAPI at{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5">/docs</code> on the backend.
          </p>
        </section>

        {/* ---------------- CTA ---------------- */}
        <section className="px-4 pb-16 sm:px-6">
          <div
            className="reveal relative mx-auto max-w-7xl overflow-hidden rounded-2xl bg-navy text-white"
            data-dir="zoom"
          >
            <img
              src="/images/hospital-exterior-1100.webp"
              alt=""
              aria-hidden
              loading="lazy"
              width={1100}
              height={429}
              className="absolute inset-y-0 left-0 h-full w-1/2 [mask-image:linear-gradient(90deg,black_30%,transparent)] object-cover opacity-70"
            />
            <div className="relative px-6 py-14 text-center sm:px-12">
              <h2 className="text-2xl font-bold sm:text-3xl">Ready to Build a Resilient Healthcare Supply Network?</h2>
              <p className="mx-auto mt-3 max-w-xl text-white/80">
                Enter the demo with a role of your choice and walk the full shortage-resolution workflow.
              </p>
              <div className="mt-7 flex flex-wrap justify-center gap-3">
                <Link
                  href="/login?demo=1"
                  className="group inline-flex items-center gap-2 rounded-lg bg-teal-accent px-6 py-3 font-semibold text-navy transition-colors hover:bg-[#3fd0bd]"
                >
                  Enter demo{" "}
                  <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" aria-hidden />
                </Link>
                <Link
                  href="/signup"
                  className="inline-flex items-center gap-2 rounded-lg border border-white/50 px-6 py-3 font-semibold transition-colors hover:bg-white/10"
                >
                  Request access
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line bg-white">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:px-6 md:grid-cols-[1.2fr_1fr_1fr_1.3fr]">
          <Logo />
          <nav aria-label="Product">
            <h2 className="text-sm font-semibold">Product</h2>
            <ul className="mt-2 space-y-1.5 text-sm text-muted">
              <li>
                <a className="hover:text-teal" href="#features">
                  Features
                </a>
              </li>
              <li>
                <a className="hover:text-teal" href="#how-it-works">
                  How it works
                </a>
              </li>
              <li>
                <Link className="hover:text-teal" href="/login?demo=1">
                  Demo
                </Link>
              </li>
            </ul>
          </nav>
          <nav aria-label="Resources">
            <h2 className="text-sm font-semibold">Resources</h2>
            <ul className="mt-2 space-y-1.5 text-sm text-muted">
              <li>
                <a className="hover:text-teal" href="#resources">
                  FAQ
                </a>
              </li>
              <li>
                <a className="hover:text-teal" href="#impact">
                  How we measure impact
                </a>
              </li>
              <li>
                <Link className="hover:text-teal" href="/signup">
                  Request access
                </Link>
              </li>
            </ul>
          </nav>
          <div>
            <p className="font-semibold">Built for a healthier, more resilient India</p>
            <p className="mt-1 text-sm text-muted">Prototype. Synthetic demo data only — not for clinical use.</p>
          </div>
        </div>
      </footer>
    </>
  );
}
