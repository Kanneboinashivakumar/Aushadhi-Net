"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FlaskConical, History, Play, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { useCan } from "@/components/AppShell";
import { GroupedBars, MultiLine } from "@/components/charts";
import { Badge, Button, Card, cx, Empty, Field, inputCls, Loading, Notice, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { ago, inr, num, pct } from "@/lib/format";
import { useFacilities, useMedicines } from "@/lib/queries";

type Policy = "baseline" | "no_action" | "optimised";
interface Stat3 {
  mean: number;
  p10: number;
  p90: number;
}
interface Sim {
  id: string;
  name: string;
  scenario_type: string;
  parameters: Record<string, unknown>;
  random_seed: number;
  status: string;
  created_at: string;
  assumptions: Record<string, unknown>;
  results: null | {
    label: string;
    policies: Record<
      Policy,
      Record<"fill_rate" | "shortage_units" | "stockout_days" | "transfers" | "transfer_units" | "cost", Stat3>
    >;
    daily_network_stock: Record<Policy, number[]>;
    facility_stockout_days: ({ facility: string } & Record<Policy, number>)[];
    runs: number;
    horizon_days: number;
  };
}

const POLICY: Record<Policy, { label: string; color: string; dashed?: boolean }> = {
  baseline: { label: "Baseline (no disruption)", color: "#8a9aa1", dashed: true },
  no_action: { label: "Disruption, no action", color: "#d94848" },
  optimised: { label: "Disruption, optimised response", color: "#087f78" },
};
const MAG: Record<string, { label: string; min: number; max: number; step: number; def: number }> = {
  demand_surge: { label: "Demand multiplier (×)", min: 1.1, max: 4, step: 0.1, def: 1.8 },
  supplier_delay: { label: "Extra supplier delay (days)", min: 1, max: 30, step: 1, def: 10 },
  route_disruption: { label: "Extra delivery delay (days)", min: 1, max: 30, step: 1, def: 7 },
  cold_chain_failure: { label: "Share of cold-chain stock lost", min: 0.1, max: 1, step: 0.05, def: 0.5 },
  recall: { label: "Share of stock recalled", min: 0.1, max: 1, step: 0.05, def: 0.4 },
};
const TITLE: Record<string, string> = {
  demand_surge: "Disease / seasonal demand surge",
  supplier_delay: "Supplier delay / failure",
  route_disruption: "Route disruption",
  cold_chain_failure: "Cold-chain failure",
  recall: "Recall / quarantine",
};

export default function CrisisPage() {
  const can = useCan();
  const qc = useQueryClient();
  const meds = useMedicines();
  const facs = useFacilities();
  const scenarios = useQuery({
    queryKey: ["scenarios"],
    queryFn: () => api<{ type: string; description: string }[]>("/simulations/scenarios"),
    staleTime: Infinity,
  });
  const history = useQuery({ queryKey: ["simulations"], queryFn: () => api<Sim[]>("/simulations?limit=10") });
  const [form, setForm] = useState({
    name: "Monsoon fever surge",
    scenario_type: "demand_surge",
    magnitude: 1.8,
    disruption_days: 14,
    horizon_days: 30,
    district: "",
    runs: 30,
    seed: 7,
  });
  const [picked, setPicked] = useState<string[]>([]);
  const [current, setCurrent] = useState<Sim | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);

  const run = useMutation({
    mutationFn: () =>
      api<Sim>("/simulations", {
        method: "POST",
        body: { ...form, district: form.district || null, medicine_ids: picked },
      }),
    onSuccess: (s) => {
      setCurrent(s);
      qc.invalidateQueries({ queryKey: ["simulations"] });
    },
  });
  const load = async (id: string) => {
    setLoadingId(id);
    try {
      setCurrent(await api<Sim>(`/simulations/${id}`));
    } finally {
      setLoadingId(null);
    }
  };

  const m = MAG[form.scenario_type];
  const districts = [...new Set((facs.data ?? []).map((f) => f.district))].sort();
  const r = current?.results;
  const series = useMemo(
    () =>
      r
        ? r.daily_network_stock.baseline.map((_, i) => ({
            x: i + 1,
            baseline: r.daily_network_stock.baseline[i],
            no_action: r.daily_network_stock.no_action[i],
            optimised: r.daily_network_stock.optimised[i],
          }))
        : [],
    [r],
  );

  return (
    <>
      <PageHeader
        crumb="Crisis Simulator"
        title="Crisis Digital Twin"
        description="Stress-test the network with a disruption and compare doing nothing against an optimised response."
        actions={<Badge tone="warn">All outputs are SIMULATED</Badge>}
      />
      <div className="grid gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
        <aside className="space-y-4">
          <Card title="Scenario builder" icon={<Zap />}>
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                run.mutate();
              }}
            >
              <Field label="Scenario name" htmlFor="s-name">
                <input
                  id="s-name"
                  required
                  minLength={3}
                  maxLength={120}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className={inputCls}
                />
              </Field>
              <fieldset>
                <legend className="mb-1.5 text-[13px] font-semibold">Disruption type</legend>
                <div className="space-y-1.5">
                  {(scenarios.data ?? []).map((s) => (
                    <label
                      key={s.type}
                      className={cx(
                        "block cursor-pointer rounded-lg border px-3 py-2 text-sm transition-colors",
                        form.scenario_type === s.type
                          ? "border-teal bg-teal-soft/50"
                          : "border-line hover:border-teal/40",
                      )}
                    >
                      <input
                        type="radio"
                        name="stype"
                        className="sr-only"
                        checked={form.scenario_type === s.type}
                        onChange={() => setForm({ ...form, scenario_type: s.type, magnitude: MAG[s.type].def })}
                      />
                      <span className="font-medium">{TITLE[s.type]}</span>
                      <span className="block text-xs text-muted">{s.description.replaceAll("`", "")}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <Field label={`${m.label}: ${form.magnitude}`} htmlFor="s-mag">
                <input
                  id="s-mag"
                  type="range"
                  min={m.min}
                  max={m.max}
                  step={m.step}
                  value={form.magnitude}
                  onChange={(e) => setForm({ ...form, magnitude: Number(e.target.value) })}
                  className="w-full accent-teal"
                />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Disruption days" htmlFor="s-dd">
                  <input
                    id="s-dd"
                    type="number"
                    min={1}
                    max={60}
                    value={form.disruption_days}
                    onChange={(e) => setForm({ ...form, disruption_days: Number(e.target.value) })}
                    className={inputCls}
                  />
                </Field>
                <Field label="Horizon (days)" htmlFor="s-h">
                  <input
                    id="s-h"
                    type="number"
                    min={7}
                    max={90}
                    value={form.horizon_days}
                    onChange={(e) => setForm({ ...form, horizon_days: Number(e.target.value) })}
                    className={inputCls}
                  />
                </Field>
              </div>
              <Field label="Affected district" htmlFor="s-d">
                <select
                  id="s-d"
                  value={form.district}
                  onChange={(e) => setForm({ ...form, district: e.target.value })}
                  className={inputCls}
                >
                  <option value="">Whole network</option>
                  {districts.map((d) => (
                    <option key={d}>{d}</option>
                  ))}
                </select>
              </Field>
              <fieldset>
                <legend className="mb-1 text-[13px] font-semibold">Medicines (default: 5 vital)</legend>
                <div className="max-h-36 space-y-1 overflow-y-auto rounded-lg border border-line p-2 text-sm">
                  {(meds.data ?? [])
                    .filter((x) => x.ven_class === "vital")
                    .map((x) => (
                      <label key={x.id} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          className="accent-teal"
                          checked={picked.includes(x.id)}
                          disabled={!picked.includes(x.id) && picked.length >= 10}
                          onChange={(e) =>
                            setPicked(e.target.checked ? [...picked, x.id] : picked.filter((p) => p !== x.id))
                          }
                        />
                        {x.label}
                        {x.storage === "cold_chain" && <span className="text-xs text-teal">❄</span>}
                      </label>
                    ))}
                </div>
              </fieldset>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Monte Carlo runs" htmlFor="s-r">
                  <input
                    id="s-r"
                    type="number"
                    min={5}
                    max={200}
                    value={form.runs}
                    onChange={(e) => setForm({ ...form, runs: Number(e.target.value) })}
                    className={inputCls}
                  />
                </Field>
                <Field label="Random seed" htmlFor="s-seed">
                  <input
                    id="s-seed"
                    type="number"
                    min={0}
                    value={form.seed}
                    onChange={(e) => setForm({ ...form, seed: Number(e.target.value) })}
                    className={inputCls}
                  />
                </Field>
              </div>
              {run.isError && <Notice tone="danger">{run.error.message}</Notice>}
              {can("simulation:run") ? (
                <Button type="submit" className="w-full" loading={run.isPending}>
                  <Play className="size-4" aria-hidden /> Run simulation
                </Button>
              ) : (
                <Notice tone="info">Your role can view past runs but not start simulations.</Notice>
              )}
            </form>
          </Card>
          <Card title="Saved runs" icon={<History />} bodyClass="p-2">
            {!history.data ? (
              <div className="p-2">
                <Loading rows={3} />
              </div>
            ) : history.data.length === 0 ? (
              <p className="p-3 text-sm text-muted">No runs yet.</p>
            ) : (
              <ul>
                {history.data.map((s) => (
                  <li key={s.id}>
                    <button
                      onClick={() => load(s.id)}
                      className={cx(
                        "w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-canvas",
                        current?.id === s.id && "bg-teal-soft/60",
                      )}
                    >
                      <span className="block font-medium">{s.name}</span>
                      <span className="text-xs text-muted">
                        {TITLE[s.scenario_type]} · seed {s.random_seed} · {ago(s.created_at)}
                        {loadingId === s.id ? " · loading…" : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </aside>

        <section className="min-w-0 space-y-4" aria-live="polite">
          {run.isPending && (
            <Card title="Running Monte Carlo replications…" icon={<FlaskConical />}>
              <Loading rows={6} label="Running simulation" />
            </Card>
          )}
          {!current && !run.isPending && (
            <Card title="Results" icon={<FlaskConical />}>
              <Empty title="Configure a disruption and run it">
                Each run replays identical random demand through three policies, so differences come from the response,
                not from noise. Results are reproducible from the seed.
              </Empty>
            </Card>
          )}
          {current && r && !run.isPending && (
            <div key={current.id} className="anim-fade space-y-4">
              <Notice tone="warn">
                <strong>{r.label}.</strong> {current.name}: {TITLE[current.scenario_type]}, {r.runs} runs ×{" "}
                {r.horizon_days} days, seed {current.random_seed}.
              </Notice>
              <div className="grid gap-3 md:grid-cols-3">
                {(Object.keys(POLICY) as Policy[]).map((p) => (
                  <div
                    key={p}
                    className="rounded-[--radius-card] border border-line bg-white p-4"
                    style={{ borderTop: `3px solid ${POLICY[p].color}` }}
                  >
                    <p className="text-sm font-semibold">{POLICY[p].label}</p>
                    <p className="mt-2 text-3xl font-bold tabular-nums">{pct(r.policies[p].fill_rate.mean, 1)}</p>
                    <p className="text-xs text-muted">
                      fill rate (P10–P90: {pct(r.policies[p].fill_rate.p10, 1)}–{pct(r.policies[p].fill_rate.p90, 1)})
                    </p>
                  </div>
                ))}
              </div>
              <Card title="Outcome comparison" subtitle="Mean across replications, with P10–P90 range" bodyClass="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <caption className="sr-only">Simulated outcomes by policy</caption>
                    <thead className="bg-canvas text-left text-xs text-muted">
                      <tr>
                        <th scope="col" className="px-4 py-2.5">
                          Metric
                        </th>
                        {(Object.keys(POLICY) as Policy[]).map((p) => (
                          <th key={p} scope="col" className="text-right last:pr-4">
                            {POLICY[p].label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(
                        [
                          ["fill_rate", "Fill rate", (v: number) => pct(v, 1)],
                          ["shortage_units", "Shortage units", (v: number) => num(v)],
                          ["stockout_days", "Facility stockout-days", (v: number) => num(v)],
                          ["transfers", "Lateral transfers", (v: number) => num(v)],
                          ["transfer_units", "Units transferred", (v: number) => num(v)],
                          ["cost", "Purchase + transfer cost (est.)", (v: number) => inr(v)],
                        ] as const
                      ).map(([k, label, fmt]) => (
                        <tr key={k} className="border-t border-line/70">
                          <th scope="row" className="px-4 py-2.5 text-left font-medium">
                            {label}
                          </th>
                          {(Object.keys(POLICY) as Policy[]).map((p) => (
                            <td key={p} className="text-right tabular-nums last:pr-4">
                              <span className="font-semibold">{fmt(r.policies[p][k].mean)}</span>
                              <span className="block text-[11px] text-muted">
                                {fmt(r.policies[p][k].p10)}–{fmt(r.policies[p][k].p90)}
                              </span>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
              <div className="grid gap-4 2xl:grid-cols-2">
                <Card title="Network usable stock over time" subtitle="Mean units across replications · simulated">
                  <MultiLine
                    data={series}
                    xLabel="Day"
                    series={(Object.keys(POLICY) as Policy[]).map((p) => ({
                      key: p,
                      name: POLICY[p].label,
                      color: POLICY[p].color,
                      dashed: POLICY[p].dashed,
                    }))}
                  />
                </Card>
                <Card title="Stockout-days by facility" subtitle="Mean per replication · simulated">
                  <GroupedBars
                    data={r.facility_stockout_days.map((f) => ({
                      ...f,
                      facility: f.facility.replace(/ (District Hospital|CHC|PHC)$/, ""),
                    }))}
                    x="facility"
                    series={(["no_action", "optimised"] as Policy[]).map((p) => ({
                      key: p,
                      name: POLICY[p].label,
                      color: POLICY[p].color,
                    }))}
                  />
                </Card>
              </div>
              <Card title="Assumptions" subtitle="Everything the simulation relied on">
                <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                  {Object.entries(current.assumptions).map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-xs text-muted">{k.replaceAll("_", " ")}</dt>
                      <dd>{Array.isArray(v) ? v.join(", ") : String(v).replaceAll("`", "")}</dd>
                    </div>
                  ))}
                </dl>
              </Card>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
