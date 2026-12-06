"use client";

import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightLeft,
  Bell,
  Boxes,
  Building2,
  CalendarClock,
  HeartPulse,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import Link from "next/link";
import { Donut, TrendArea } from "@/components/charts";
import {
  Badge,
  Card,
  DemoTag,
  Empty,
  ErrorState,
  Loading,
  PageHeader,
  RiskBadge,
  Stat,
  statusColor,
  StatusPill,
} from "@/components/ui";
import { api, type FacilityStatus, type Proposal, type Risk } from "@/lib/api";
import { ago, inr, num } from "@/lib/format";

interface Summary {
  kpis: {
    facilities: number;
    districts: number;
    medicines_tracked: number;
    vital_medicines: number;
    stockout_risks: number;
    critical_risks: number;
    redistribution_opportunities: number;
    expiring_units: number;
    projected_waste_units: number;
    projected_waste_value: number;
    low_confidence_positions: number;
    network_coverage_pct: number;
  };
  stock_health: Record<FacilityStatus, number>;
  facilities: { id: string; name: string; coverage_pct: number; status: FacilityStatus; district: string }[];
  alerts: { id: string; severity: string; title: string; alert_type: string; created_at: string }[];
  pending_transfers: Proposal[];
  top_risks: {
    facility: string;
    medicine: string;
    medicine_id: string;
    facility_id: string;
    days_of_stock: number | null;
    usable: number;
    risk: Risk;
  }[];
  consumption_trend: { date: string; units: number }[];
  generated_at: string;
}

const sevTone = { critical: "danger", high: "danger", medium: "warn", low: "neutral" } as const;
const alertHref: Record<string, string> = {
  stockout_risk: "/app/predictions",
  data_confidence: "/app/inventory?low_confidence=true",
  expiry_risk: "/app/inventory",
};
const alertIcon: Record<string, typeof AlertTriangle> = {
  stockout_risk: AlertTriangle,
  data_confidence: ShieldAlert,
  expiry_risk: CalendarClock,
};

export default function Dashboard() {
  const q = useQuery({ queryKey: ["dashboard"], queryFn: () => api<Summary>("/dashboard/summary") });
  const d = q.data;
  return (
    <>
      <PageHeader
        crumb="Overview"
        title="Network Command Center"
        description="Executive view of stock health, risk and pending decisions across the network."
        actions={
          <>
            <DemoTag />
            {d && <span className="text-xs text-muted">Computed {ago(d.generated_at)}</span>}
          </>
        }
      />
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {d ? (
          <>
            <Stat
              icon={<Building2 />}
              value={d.kpis.facilities}
              label="Healthcare facilities"
              hint={`Across ${d.kpis.districts} districts`}
            />
            <Stat
              icon={<Boxes />}
              value={d.kpis.medicines_tracked}
              label="Medicines tracked"
              hint={`${d.kpis.vital_medicines} classified vital (VEN)`}
            />
            <Stat
              icon={<AlertTriangle />}
              tone="danger"
              value={d.kpis.stockout_risks}
              label="Stockout risks"
              hint={`${d.kpis.critical_risks} critical · within lead time`}
            />
            <Stat
              icon={<ArrowRightLeft />}
              tone="ok"
              value={d.kpis.redistribution_opportunities}
              label="Redistribution opportunities"
              hint="At-risk items with eligible donors"
            />
          </>
        ) : (
          Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-[84px]" />)
        )}
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.35fr_1fr]">
        <Card
          title="Priority alert queue"
          subtitle="Derived from current stock positions; resolves automatically when the cause clears"
          icon={<Bell />}
          action={
            <Link
              href="/app/predictions"
              className="inline-flex items-center gap-1 text-sm font-semibold text-teal hover:underline"
            >
              View risks <ArrowRight className="size-4" aria-hidden />
            </Link>
          }
          bodyClass="p-2"
        >
          {!d ? (
            <div className="p-3">
              <Loading rows={5} />
            </div>
          ) : d.alerts.length === 0 ? (
            <div className="p-3">
              <Empty title="No open alerts">Every facility is above its risk thresholds.</Empty>
            </div>
          ) : (
            <ul>
              {d.alerts.map((a) => {
                const Icon = alertIcon[a.alert_type] ?? AlertTriangle;
                return (
                  <li key={a.id}>
                    <Link
                      href={alertHref[a.alert_type] ?? "/app/inventory"}
                      className="group flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-canvas"
                    >
                      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-canvas text-teal group-hover:bg-white">
                        <Icon className="size-4" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{a.title}</span>
                        <span className="block text-xs text-muted">
                          {a.alert_type.replace("_", " ")} · {ago(a.created_at)}
                        </span>
                      </span>
                      <Badge tone={sevTone[a.severity as keyof typeof sevTone]}>{a.severity}</Badge>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card
          title="Stock health"
          subtitle="Facility coverage = share of medicines not at high/critical risk"
          icon={<HeartPulse />}
        >
          {!d ? (
            <Loading rows={4} />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-6">
                <Donut
                  center={`${d.kpis.network_coverage_pct}%`}
                  sub="network coverage"
                  data={(["healthy", "moderate", "at_risk"] as FacilityStatus[]).map((s) => ({
                    name: s,
                    value: d.stock_health[s],
                    color: statusColor[s],
                  }))}
                />
                <ul className="space-y-2 text-sm">
                  {(["healthy", "moderate", "at_risk"] as FacilityStatus[]).map((s) => (
                    <li key={s} className="flex items-center justify-between gap-8">
                      <StatusPill status={s} />
                      <span className="font-semibold tabular-nums">{d.stock_health[s]}</span>
                    </li>
                  ))}
                  <li className="pt-1 text-xs text-muted">≥80% healthy · 50–79% moderate · &lt;50% at risk</li>
                </ul>
              </div>
              <ul className="mt-4 space-y-2">
                {[...d.facilities]
                  .sort((a, b) => a.coverage_pct - b.coverage_pct)
                  .slice(0, 5)
                  .map((f) => (
                    <li key={f.id} className="text-sm">
                      <div className="flex justify-between">
                        <Link href={`/app/facilities?id=${f.id}`} className="font-medium hover:text-teal">
                          {f.name}
                        </Link>
                        <span className="text-muted tabular-nums">{f.coverage_pct}%</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full transition-[width] duration-700"
                          style={{ width: `${f.coverage_pct}%`, background: statusColor[f.status] }}
                        />
                      </div>
                    </li>
                  ))}
              </ul>
            </>
          )}
        </Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.35fr_1fr]">
        <Card
          title="Demand vs supply signal"
          subtitle="Network consumption, last 30 days (units/day) · source: consumption ledger"
          icon={<TrendingUp />}
        >
          {!d ? (
            <div className="skeleton h-[220px]" />
          ) : (
            <TrendArea data={d.consumption_trend} x="date" y="units" unit="units" />
          )}
          {d && (
            <p className="sr-only">
              Network consumption over 30 days ranged from {Math.min(...d.consumption_trend.map((t) => t.units))} to{" "}
              {Math.max(...d.consumption_trend.map((t) => t.units))} units per day.
            </p>
          )}
          {d && (
            <div className="mt-3 grid grid-cols-3 gap-3 text-sm">
              <div className="rounded-lg bg-canvas px-3 py-2">
                <p className="text-xs text-muted">Expiry exposure (60 days)</p>
                <p className="font-semibold">{num(d.kpis.expiring_units)} units</p>
              </div>
              <Link
                href="/app/inventory?tab=expiry"
                className="rounded-lg bg-canvas px-3 py-2 transition-colors hover:bg-teal-soft/60"
              >
                <p className="text-xs text-muted">Projected to expire unused</p>
                <p className="font-semibold">
                  {num(d.kpis.projected_waste_units)} units · {inr(d.kpis.projected_waste_value)}
                </p>
              </Link>
              <Link
                href="/app/inventory?low_confidence=true"
                className="rounded-lg bg-canvas px-3 py-2 transition-colors hover:bg-teal-soft/60"
              >
                <p className="text-xs text-muted">Positions needing physical verification</p>
                <p className="font-semibold">{d.kpis.low_confidence_positions}</p>
              </Link>
            </div>
          )}
        </Card>

        <Card
          title="Recommended actions"
          subtitle="Shortest stock cover first"
          icon={<ArrowRightLeft />}
          bodyClass="p-2"
        >
          {!d ? (
            <div className="p-3">
              <Loading rows={4} />
            </div>
          ) : (
            <ul className="divide-y divide-line/60">
              {d.pending_transfers.map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
                  <ArrowRightLeft className="size-4 shrink-0 text-teal" aria-hidden />
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="truncate font-medium">
                      Approve {p.proposed_quantity} × {p.medicine.name}
                    </p>
                    <p className="truncate text-xs text-muted">
                      {p.source.name} → {p.destination.name}
                    </p>
                  </div>
                  <Link
                    href={`/app/redistribution?proposal=${p.id}`}
                    className="text-sm font-semibold text-teal hover:underline"
                  >
                    Review
                  </Link>
                </li>
              ))}
              {d.top_risks.map((r) => (
                <li key={r.facility_id + r.medicine_id} className="flex items-center gap-3 px-3 py-2.5">
                  <RiskBadge risk={r.risk} />
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="truncate font-medium">{r.medicine}</p>
                    <p className="truncate text-xs text-muted">
                      {r.facility} · {r.days_of_stock ?? "—"} days of stock
                    </p>
                  </div>
                  <Link
                    href={`/app/predictions?medicine_id=${r.medicine_id}&facility_id=${r.facility_id}`}
                    className="text-sm font-semibold text-teal hover:underline"
                  >
                    Inspect
                  </Link>
                </li>
              ))}
              {d.pending_transfers.length === 0 && d.top_risks.length === 0 && (
                <li className="p-3">
                  <Empty title="Nothing needs action right now" />
                </li>
              )}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
