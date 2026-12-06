"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Building, Plug, SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { useCan } from "@/components/AppShell";
import { Badge, Button, Card, ErrorState, Field, inputCls, Loading, Notice, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { ago, num } from "@/lib/format";

type Rules = Record<string, number>;
interface Settings {
  rules: Rules;
  defaults: Rules;
  integrations: Record<string, string>;
  organisation: Record<string, string>;
}

const RULES: [string, string, string, number, number][] = [
  ["lookback_days", "Consumption lookback", "days used for mean daily demand", 7, 90],
  ["lead_time_days", "Replenishment lead time", "days", 1, 60],
  ["safety_stock_days", "Safety stock", "days of mean demand", 0, 60],
  ["review_period_days", "Procurement review period", "days covered beyond lead time", 1, 90],
  ["expiry_horizon_days", "Expiry horizon", "days counted as expiry exposure", 7, 365],
  ["min_remaining_shelf_days", "Minimum shelf life on transfer", "days remaining on arrival", 0, 365],
  ["max_transfer_km", "Maximum transfer distance", "km (straight line)", 10, 1000],
  ["min_transfer_qty", "Minimum transfer quantity", "units", 1, 10000],
  ["confidence_threshold", "Verification threshold", "data-confidence score (0–100)", 0, 100],
  ["stale_after_hours", "Count considered stale after", "hours", 1, 720],
];

export default function SettingsPage() {
  const can = useCan();
  const qc = useQueryClient();
  const s = useQuery({ queryKey: ["settings"], queryFn: () => api<Settings>("/settings") });
  const health = useQuery({
    queryKey: ["system-health"],
    queryFn: () => api<Record<string, string | number | boolean | null>>("/system/health"),
    refetchInterval: 15_000,
  });
  const [rules, setRules] = useState<Rules | null>(null);
  useEffect(() => {
    if (s.data && !rules) setRules(s.data.rules);
  }, [s.data, rules]);
  const save = useMutation({
    mutationFn: (r: Rules) => api<Rules>("/settings/rules", { method: "PUT", body: r }),
    onSuccess: (r) => {
      setRules(r);
      qc.invalidateQueries(); // every derived number depends on these rules
    },
  });
  const editable = can("settings:manage");
  const dirty = !!(rules && s.data && RULES.some(([k]) => rules[k] !== s.data.rules[k]));

  return (
    <>
      <PageHeader
        crumb="Settings"
        title="Settings"
        description="Network rules that drive risk, redistribution and procurement, plus integration status."
      />
      {s.isError ? (
        <ErrorState error={s.error} onRetry={() => s.refetch()} />
      ) : !s.data || !rules ? (
        <Loading rows={6} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
          <Card
            title="Network rules"
            icon={<SlidersHorizontal />}
            subtitle="Changes apply immediately to every calculation and are audited"
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                save.mutate(rules);
              }}
            >
              <div className="grid gap-x-5 gap-y-3 sm:grid-cols-2">
                {RULES.map(([k, label, hint, min, max]) => (
                  <Field key={k} label={label} htmlFor={`r-${k}`} hint={`${hint} · default ${s.data.defaults[k]}`}>
                    <input
                      id={`r-${k}`}
                      type="number"
                      required
                      min={min}
                      max={max}
                      disabled={!editable}
                      value={rules[k]}
                      onChange={(e) => setRules({ ...rules, [k]: Number(e.target.value) })}
                      className={inputCls}
                    />
                  </Field>
                ))}
              </div>
              {save.isError && (
                <div className="mt-3">
                  <Notice tone="danger">{save.error.message}</Notice>
                </div>
              )}
              {save.isSuccess && !dirty && (
                <div className="mt-3">
                  <Notice tone="ok">Rules saved. Positions, alerts and forecasts were recalculated.</Notice>
                </div>
              )}
              {editable ? (
                <div className="mt-4 flex justify-end gap-2">
                  <Button type="button" variant="secondary" onClick={() => setRules(s.data.defaults)}>
                    Reset to defaults
                  </Button>
                  <Button type="button" variant="ghost" disabled={!dirty} onClick={() => setRules(s.data.rules)}>
                    Discard
                  </Button>
                  <Button type="submit" loading={save.isPending} disabled={!dirty}>
                    Save rules
                  </Button>
                </div>
              ) : (
                <div className="mt-3">
                  <Notice tone="info">Only administrators can change network rules.</Notice>
                </div>
              )}
            </form>
          </Card>
          <div className="space-y-4">
            <Card title="Integrations" icon={<Plug />}>
              <ul className="space-y-2 text-sm">
                {Object.entries(s.data.integrations).map(([k, v]) => (
                  <li key={k} className="flex items-center justify-between gap-2">
                    <span className="capitalize">{k === "gemini" ? "Gemini assistant (explanations only)" : k}</span>
                    {v === "configured" ? (
                      <Badge tone="ok">Configured</Badge>
                    ) : v === "not_configured" ? (
                      <Badge>Not configured</Badge>
                    ) : (
                      <Badge tone="teal">{v}</Badge>
                    )}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-muted">
                API keys live only in server-side environment variables and are never sent to the browser.
              </p>
            </Card>
            <Card title="System health" icon={<Activity />}>
              {!health.data ? (
                <Loading rows={4} />
              ) : (
                <dl className="grid grid-cols-2 gap-2 text-sm">
                  <dt className="text-muted">Database</dt>
                  <dd>{String(health.data.database)}</dd>
                  <dt className="text-muted">Live clients</dt>
                  <dd>{num(Number(health.data.websocket_clients))}</dd>
                  <dt className="text-muted">Network events</dt>
                  <dd>{num(Number(health.data.network_events))}</dd>
                  <dt className="text-muted">Audit events</dt>
                  <dd>{num(Number(health.data.audit_events))}</dd>
                  <dt className="text-muted">Last event</dt>
                  <dd>{ago(health.data.last_event_at as string | null)}</dd>
                  <dt className="text-muted">Demo simulator</dt>
                  <dd>{health.data.demo_mode ? `on · every ${health.data.demo_simulator_interval}s` : "off"}</dd>
                </dl>
              )}
            </Card>
            <Card title="Organisation" icon={<Building />}>
              <dl className="space-y-2 text-sm">
                {Object.entries(s.data.organisation).map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-xs text-muted capitalize">{k.replace("_", " ")}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
