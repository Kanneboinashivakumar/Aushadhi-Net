"use client";

import { useQuery } from "@tanstack/react-query";
import { Download, FileText, Printer, ScrollText } from "lucide-react";
import { useState } from "react";
import { useCan } from "@/components/AppShell";
import { Badge, Button, Card, DemoTag, Empty, ErrorState, inputCls, Loading, PageHeader, Stat } from "@/components/ui";
import { API_BASE, api, qs } from "@/lib/api";
import { num, time } from "@/lib/format";

interface Reports {
  kpi_definitions: { name: string; formula: string }[];
  kpis: Record<string, number | null>;
  available: { type: string; title: string; format: string }[];
}
interface AuditRow {
  id: string;
  action: string;
  actor: string;
  entity_type: string;
  entity_id: string | null;
  before: unknown;
  after: unknown;
  reason: string | null;
  occurred_at: string;
}

const KPI_LABEL: Record<string, string> = {
  usable_units: "Usable units",
  positions_at_risk: "Positions at high/critical risk",
  expiry_exposure_units: "Units in expiry window",
  low_confidence_positions: "Low-confidence positions",
  transfers_completed: "Transfers received",
  transfer_fulfilment_pct: "Transfer fulfilment %",
  open_alerts: "Open alerts",
  open_purchase_orders: "Open purchase orders",
};
const PAGE = 25;

export default function ReportsPage() {
  const can = useCan();
  const canExport = can("reports:export");
  const rep = useQuery({ queryKey: ["reports"], queryFn: () => api<Reports>("/reports") });
  const [action, setAction] = useState("");
  const [page, setPage] = useState(0);
  const auditQ = useQuery({
    queryKey: ["audit", action, page],
    queryFn: () =>
      api<{ total: number; items: AuditRow[] }>(
        `/audit-events${qs({ action: action || undefined, limit: PAGE, offset: page * PAGE })}`,
      ),
    enabled: canExport,
    placeholderData: (p) => p,
  });
  const csvHref = (t: string) =>
    t === "inventory" ? `${API_BASE}/inventory/export.csv` : `${API_BASE}/reports/${t}.csv`;
  const total = auditQ.data?.total ?? 0;

  return (
    <>
      <PageHeader
        crumb="Reports"
        title="Reports & Audit"
        description="Network KPIs with their exact formulas, CSV exports and the append-only audit trail."
        actions={
          <>
            <DemoTag />
            <Button variant="secondary" onClick={() => window.print()}>
              <Printer className="size-4" aria-hidden /> Print / save PDF
            </Button>
          </>
        }
      />
      {rep.isError ? (
        <ErrorState error={rep.error} onRetry={() => rep.refetch()} />
      ) : !rep.data ? (
        <Loading rows={4} />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {Object.entries(rep.data.kpis).map(([k, v]) => (
              <Stat key={k} value={v === null ? "—" : num(v)} label={KPI_LABEL[k] ?? k} />
            ))}
          </div>
          <div className="grid gap-4 xl:grid-cols-2">
            <Card title="KPI definitions" icon={<FileText />} subtitle="How every number in this product is calculated">
              <dl className="space-y-2.5 text-sm">
                {rep.data.kpi_definitions.map((d) => (
                  <div key={d.name}>
                    <dt className="font-medium">{d.name}</dt>
                    <dd className="font-mono text-xs text-muted">{d.formula}</dd>
                  </div>
                ))}
              </dl>
            </Card>
            <Card
              title="Exports"
              icon={<Download />}
              subtitle="Generated from live data at download time; every export is audited"
            >
              <ul className="divide-y divide-line/70">
                {rep.data.available.map((r) => (
                  <li key={r.type} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="text-sm">
                      {r.title} <Badge>{r.format.toUpperCase()}</Badge>
                    </span>
                    {canExport ? (
                      <a
                        href={csvHref(r.type)}
                        className="inline-flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-sm font-medium hover:border-teal"
                      >
                        <Download className="size-4" aria-hidden /> Download
                      </a>
                    ) : (
                      <span className="text-xs text-muted">No export permission</span>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      )}

      {canExport && (
        <Card
          className="mt-4"
          title="Audit trail"
          icon={<ScrollText />}
          subtitle={`${num(total)} events · append-only`}
          bodyClass="p-0"
          action={
            <label className="flex items-center gap-2 text-sm">
              <span className="sr-only">Filter by action</span>
              <select
                value={action}
                onChange={(e) => {
                  setAction(e.target.value);
                  setPage(0);
                }}
                className={inputCls + " h-9 w-48"}
              >
                <option value="">All actions</option>
                {[
                  "auth",
                  "inventory",
                  "transfer",
                  "purchase_order",
                  "user",
                  "settings",
                  "simulation",
                  "report",
                  "facility",
                ].map((a) => (
                  <option key={a} value={a}>
                    {a.replace("_", " ")}.*
                  </option>
                ))}
              </select>
            </label>
          }
        >
          {auditQ.isError ? (
            <div className="p-4">
              <ErrorState error={auditQ.error} onRetry={() => auditQ.refetch()} />
            </div>
          ) : !auditQ.data ? (
            <div className="p-4">
              <Loading rows={6} />
            </div>
          ) : auditQ.data.items.length === 0 ? (
            <div className="p-4">
              <Empty title="No audit events match" />
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <caption className="sr-only">Audit events</caption>
                  <thead className="bg-canvas text-left text-xs text-muted">
                    <tr>
                      <th scope="col" className="px-4 py-2.5">
                        When
                      </th>
                      <th scope="col">Actor</th>
                      <th scope="col">Action</th>
                      <th scope="col">Entity</th>
                      <th scope="col" className="pr-4">
                        Change
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditQ.data.items.map((a) => (
                      <tr key={a.id} className="border-t border-line/70 align-top">
                        <td className="px-4 py-2 whitespace-nowrap text-muted tabular-nums">{time(a.occurred_at)}</td>
                        <td className="py-2">{a.actor}</td>
                        <td className="py-2 font-mono text-xs">{a.action}</td>
                        <td className="py-2 text-xs text-muted">
                          {a.entity_type}
                          {a.entity_id ? ` · ${a.entity_id.slice(0, 8)}` : ""}
                        </td>
                        <td className="max-w-md py-2 pr-4 font-mono text-[11px] text-muted">
                          {a.reason && <span className="block text-ink">“{a.reason}”</span>}
                          {a.after != null && <span className="line-clamp-2 break-all">{JSON.stringify(a.after)}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-sm text-muted">
                <span>
                  {page * PAGE + 1}–{Math.min(total, (page + 1) * PAGE)} of {num(total)}
                </span>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={(page + 1) * PAGE >= total}
                    onClick={() => setPage(page + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </>
          )}
        </Card>
      )}
    </>
  );
}
