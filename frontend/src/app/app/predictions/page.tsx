"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRightLeft,
  BarChart3,
  FlaskConical,
  MessageSquareText,
  RefreshCw,
  ShoppingCart,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { ForecastChart, type ForecastPoint } from "@/components/charts";
import {
  Badge,
  Button,
  Card,
  DemoTag,
  Dialog,
  Empty,
  ErrorState,
  Loading,
  Notice,
  PageHeader,
  REASON_TEXT,
  RiskBadge,
  Select,
} from "@/components/ui";
import { api, qs, type Confidence, type Risk } from "@/lib/api";
import { ago, date, num, pct } from "@/lib/format";
import { useFacilities, useMedicines } from "@/lib/queries";

interface Forecast {
  id: string;
  medicine: string;
  model_name: string;
  model_version: string;
  generated_at: string;
  input_freshness_at: string;
  horizon_days: number;
  metrics: { mae: number | null; wape: number | null; bias: number | null };
  history: { date: string; actual: number }[];
  forecast: { date: string; mean: number; lower: number; upper: number }[];
  candidates: Record<string, { mae: number; wape: number | null; bias: number | null }>;
  assumptions: Record<string, string | number>;
}
interface RiskRow {
  facility_id: string;
  facility: string;
  medicine_id: string;
  medicine: string;
  category: string;
  ven_class: string;
  risk: Risk;
  usable: number;
  avg_daily: number | null;
  days_of_stock: number | null;
  shortfall: number;
  inbound_units: number;
  confidence: Confidence;
  requires_verification: boolean;
}
interface Explanation {
  text: string;
  engine: string;
  citations: string[];
}

const MODEL_LABEL: Record<string, string> = {
  moving_average_7d: "7-day moving average",
  seasonal_naive_weekly: "Seasonal naive (weekly)",
  damped_holt: "Damped Holt trend",
  damped_holt_weekday: "Damped Holt + weekday profile",
};

function PredictionsInner() {
  const params = useSearchParams();
  const qc = useQueryClient();
  const meds = useMedicines();
  const facs = useFacilities();
  const [medicine, setMedicine] = useState(params.get("medicine_id") ?? "");
  const [facility, setFacility] = useState(params.get("facility_id") ?? "");
  const [riskFilter, setRiskFilter] = useState("");
  const [explainFor, setExplainFor] = useState<RiskRow | null>(null);
  const medId = medicine || meds.data?.find((m) => m.label.startsWith("Paracetamol"))?.id || meds.data?.[0]?.id || "";

  const fc = useQuery({
    queryKey: ["forecast", medId, facility],
    queryFn: () => api<Forecast>(`/forecasts/latest${qs({ medicine_id: medId, facility_id: facility })}`),
    enabled: !!medId,
  });
  const evaluation = useQuery({
    queryKey: ["forecast", "evaluation"],
    queryFn: () =>
      api<{
        count: number;
        median_wape: number;
        mean_abs_bias: number;
        model_selection: Record<string, number>;
        note: string;
      }>("/forecasts/evaluation"),
  });
  const risks = useQuery({
    queryKey: ["risks", riskFilter],
    queryFn: () =>
      api<{ items: RiskRow[]; total: number; assumptions: Record<string, string | number> }>(
        `/stockout-risks${qs({ risk: riskFilter, limit: 50 })}`,
      ),
  });
  const rerun = useMutation({
    mutationFn: () =>
      api<Forecast>("/forecasts/run", {
        method: "POST",
        body: { medicine_id: medId, facility_id: facility || null, horizon_days: 28 },
      }),
    onSuccess: (data) => qc.setQueryData(["forecast", medId, facility], data),
  });
  const explain = useQuery({
    queryKey: ["forecast", "explain", explainFor?.facility_id, explainFor?.medicine_id],
    queryFn: () =>
      api<Explanation>("/assistant/explain", {
        method: "POST",
        body: { topic: "stockout_risk", facility_id: explainFor?.facility_id, medicine_id: explainFor?.medicine_id },
      }),
    enabled: !!explainFor,
    staleTime: 60_000,
  });

  const chart: ForecastPoint[] = useMemo(() => {
    if (!fc.data) return [];
    const hist = fc.data.history.slice(-45).map((h) => ({ date: h.date, actual: h.actual }));
    const fut = fc.data.forecast.map((f) => ({
      date: f.date,
      mean: f.mean,
      band: [f.lower, f.upper] as [number, number],
    }));
    return [...hist, ...fut];
  }, [fc.data]);
  const f = fc.data;

  return (
    <>
      <PageHeader
        crumb="Predictions"
        title="Predictive Intelligence"
        description="Demand forecasts with held-out evaluation, stockout risk with explicit assumptions, and recommended next actions."
        actions={<DemoTag />}
      />

      <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Card
          title={`Demand forecast${f ? ` — ${f.medicine}` : ""}`}
          subtitle={`Units/day · ${facility ? (facs.data?.find((x) => x.id === facility)?.name ?? "facility") : "network total"} · source: consumption ledger (synthetic)`}
          icon={<BarChart3 />}
          action={
            <div className="flex flex-wrap items-end gap-2">
              <Select
                id="p-med"
                label="Medicine"
                value={medId}
                onChange={setMedicine}
                options={(meds.data ?? []).map((m) => ({ value: m.id, label: m.label }))}
                className="w-48"
              />
              <Select
                id="p-fac"
                label="Scope"
                value={facility}
                onChange={setFacility}
                options={[
                  { value: "", label: "Network total" },
                  ...(facs.data ?? []).map((x) => ({ value: x.id, label: x.name })),
                ]}
                className="w-48"
              />
              <Button variant="secondary" onClick={() => rerun.mutate()} loading={rerun.isPending} disabled={!medId}>
                <RefreshCw className="size-4" aria-hidden /> Re-run
              </Button>
            </div>
          }
        >
          {fc.isError ? (
            <ErrorState error={fc.error} onRetry={() => fc.refetch()} />
          ) : !f ? (
            <div className="skeleton h-[280px]" />
          ) : (
            <>
              <ForecastChart data={chart} boundary={f.forecast[0].date} />
              <p className="sr-only">
                {f.medicine} forecast for the next {f.horizon_days} days averages{" "}
                {Math.round(f.forecast.reduce((a, b) => a + b.mean, 0) / f.forecast.length)} units per day using the{" "}
                {MODEL_LABEL[f.model_name]} model.
              </p>
              <p className="mt-2 text-xs text-muted">
                Shaded band: approximate 80% interval from held-out residuals (not formally calibrated). Generated{" "}
                {ago(f.generated_at)} · model v{f.model_version}.
              </p>
            </>
          )}
          {rerun.isError && <Notice tone="danger">{rerun.error.message}</Notice>}
        </Card>

        <Card title="Model evaluation" subtitle="Chronological split — never shuffled" icon={<FlaskConical />}>
          {!f ? (
            <Loading rows={5} />
          ) : (
            <div className="space-y-4 text-sm">
              <div>
                <p className="text-xs text-muted">Selected model (lowest validation WAPE)</p>
                <p className="font-semibold">{MODEL_LABEL[f.model_name] ?? f.model_name}</p>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                {[
                  ["MAE", f.metrics.mae === null ? "—" : `${num(f.metrics.mae, 1)}`],
                  ["WAPE", pct(f.metrics.wape, 1)],
                  ["Bias", pct(f.metrics.bias, 1)],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-lg bg-canvas py-2">
                    <div className="text-xs text-muted">{k}</div>
                    <div className="text-lg font-bold tabular-nums">{v}</div>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted">
                Measured on the last 14 days, which the selected model did not see. WAPE is undefined (—) when actual
                demand is zero.
              </p>
              <table className="w-full text-xs">
                <caption className="mb-1 text-left font-semibold">Candidates on the validation window</caption>
                <thead className="text-left text-muted">
                  <tr>
                    <th scope="col">Model</th>
                    <th scope="col" className="text-right">
                      WAPE
                    </th>
                    <th scope="col" className="text-right">
                      MAE
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(f.candidates).map(([k, v]) => (
                    <tr key={k} className={k === f.model_name ? "font-semibold text-teal" : ""}>
                      <td className="py-0.5">{MODEL_LABEL[k] ?? k}</td>
                      <td className="text-right tabular-nums">{pct(v.wape, 1)}</td>
                      <td className="text-right tabular-nums">{num(v.mae, 1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {evaluation.data && evaluation.data.count > 0 && (
                <div className="rounded-lg border border-line p-3 text-xs">
                  <p className="font-semibold">Across {evaluation.data.count} network forecasts</p>
                  <p className="text-muted">
                    Median WAPE {pct(evaluation.data.median_wape, 1)} · mean |bias|{" "}
                    {pct(evaluation.data.mean_abs_bias, 1)}
                  </p>
                </div>
              )}
              <p className="text-xs text-muted">
                Input freshness: {date(f.input_freshness_at)} · {String(f.assumptions.missing_days)}
              </p>
            </div>
          )}
        </Card>
      </div>

      <Card
        className="mt-4"
        title="Stockout risk — by facility and medicine"
        subtitle={
          risks.data
            ? `Rule: ${risks.data.assumptions.formula}. Lookback ${risks.data.assumptions.lookback_days}d, lead time ${risks.data.assumptions.lead_time_days}d, safety ${risks.data.assumptions.safety_stock_days}d.`
            : undefined
        }
        icon={<AlertTriangle />}
        action={
          <Select
            id="risk-f"
            label="Risk level"
            value={riskFilter}
            onChange={setRiskFilter}
            options={[
              { value: "", label: "All at-risk" },
              { value: "critical", label: "Critical" },
              { value: "high", label: "High" },
              { value: "medium", label: "Medium" },
            ]}
            className="w-40"
          />
        }
        bodyClass="p-0"
      >
        {risks.isError ? (
          <div className="p-4">
            <ErrorState error={risks.error} onRetry={() => risks.refetch()} />
          </div>
        ) : !risks.data ? (
          <div className="p-4">
            <Loading rows={6} />
          </div>
        ) : risks.data.items.length === 0 ? (
          <div className="p-4">
            <Empty title="No positions at risk" />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <caption className="sr-only">Stockout risk table</caption>
              <thead className="bg-canvas text-left text-xs text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2.5">
                    Medicine
                  </th>
                  <th scope="col">Facility</th>
                  <th scope="col" className="text-right">
                    Usable
                  </th>
                  <th scope="col" className="text-right">
                    Avg/day
                  </th>
                  <th scope="col" className="text-right">
                    Days of stock
                  </th>
                  <th scope="col" className="text-right">
                    Shortfall
                  </th>
                  <th scope="col" className="pl-4">
                    Confidence
                  </th>
                  <th scope="col">Risk</th>
                  <th scope="col" className="pr-4 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {risks.data.items.map((r) => (
                  <tr key={r.facility_id + r.medicine_id} className="border-t border-line/70 hover:bg-teal-soft/25">
                    <th scope="row" className="px-4 py-2.5 text-left font-medium">
                      {r.medicine}
                      {r.ven_class === "vital" && <span className="ml-1 text-xs font-semibold text-danger">Vital</span>}
                    </th>
                    <td>{r.facility}</td>
                    <td className="text-right tabular-nums">{num(r.usable)}</td>
                    <td className="text-right tabular-nums">{r.avg_daily ?? "—"}</td>
                    <td className="text-right font-semibold tabular-nums">{r.days_of_stock ?? "—"}</td>
                    <td className="text-right tabular-nums">
                      {num(r.shortfall)}
                      {r.inbound_units > 0 && (
                        <span className="block text-[11px] text-success">+{num(r.inbound_units)} inbound</span>
                      )}
                    </td>
                    <td className="pl-4">
                      <span className="tabular-nums">{r.confidence.score}</span>
                      {r.requires_verification && (
                        <span className="block text-[11px] font-semibold text-warning">verify count</span>
                      )}
                    </td>
                    <td>
                      <RiskBadge risk={r.risk} />
                    </td>
                    <td className="pr-4">
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setExplainFor(r)}
                          aria-label={`Explain risk for ${r.medicine} at ${r.facility}`}
                        >
                          <MessageSquareText className="size-4" aria-hidden /> Explain
                        </Button>
                        <Link
                          href={`/app/redistribution?medicine_id=${r.medicine_id}`}
                          className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[13px] font-medium text-teal hover:bg-teal-soft/60"
                        >
                          <ArrowRightLeft className="size-4" aria-hidden /> Transfer
                        </Link>
                        <Link
                          href={`/app/procurement?facility_id=${r.facility_id}`}
                          className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[13px] font-medium text-teal hover:bg-teal-soft/60"
                        >
                          <ShoppingCart className="size-4" aria-hidden /> Procure
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Dialog open={!!explainFor} onClose={() => setExplainFor(null)} title="Why is this at risk?" variant="modal">
        {explainFor && (
          <div className="space-y-3 text-sm">
            <p className="font-semibold">
              {explainFor.medicine} · {explainFor.facility}
            </p>
            {explain.isPending ? (
              <Loading rows={3} />
            ) : explain.isError ? (
              <ErrorState error={explain.error} />
            ) : (
              <>
                <p className="leading-relaxed">{explain.data.text}</p>
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone={explain.data.engine.startsWith("gemini") ? "teal" : "neutral"}>
                    {explain.data.engine.startsWith("gemini")
                      ? `Explained by ${explain.data.engine}`
                      : "Deterministic explanation (AI not used)"}
                  </Badge>
                  {explainFor.confidence.reasons.map((r) => (
                    <Badge key={r} tone="warn">
                      {REASON_TEXT[r] ?? r}
                    </Badge>
                  ))}
                </div>
                <p className="text-xs text-muted">
                  Sources: {explain.data.citations.join(" · ")}. All numbers are computed by the backend; the AI only
                  rephrases them.
                </p>
              </>
            )}
          </div>
        )}
      </Dialog>
    </>
  );
}

export default function PredictionsPage() {
  return (
    <Suspense fallback={<Loading rows={8} />}>
      <PredictionsInner />
    </Suspense>
  );
}
