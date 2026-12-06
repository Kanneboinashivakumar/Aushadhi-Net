"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useCan } from "@/components/AppShell";
import {
  Badge,
  Button,
  ConfidenceMeter,
  cx,
  Dialog,
  ErrorState,
  Field,
  inputCls,
  Loading,
  Notice,
  REASON_TEXT,
} from "@/components/ui";
import { api, newKey, qs, type Position } from "@/lib/api";
import { date, num } from "@/lib/format";

export interface Batch {
  id: string;
  batch_number: string;
  supplier: string | null;
  received_quantity: number;
  available_quantity: number;
  expires_on: string;
  days_to_expiry: number;
  quarantine_status: string;
  storage_status: string;
  usable: boolean;
  block_reason: string | null;
  fefo_rank: number | null;
}
export interface Txn {
  id: string;
  type: string;
  quantity_delta: number;
  batch_number: string | null;
  reason: string | null;
  occurred_at: string;
  reference_type: string | null;
}

export function PositionDrawer({ position: p, onClose }: { position: Position | null; onClose: () => void }) {
  const can = useCan();
  const qc = useQueryClient();
  const enabled = !!p;
  // Queries and mutations below only run while a position is open.
  const ref = { facility_id: p?.facility_id ?? "", medicine_id: p?.medicine_id ?? "" };
  const batches = useQuery({
    queryKey: ["batches", p?.facility_id, p?.medicine_id],
    queryFn: () => api<Batch[]>(`/inventory/batches${qs(ref)}`),
    enabled,
  });
  const txns = useQuery({
    queryKey: ["txns", p?.facility_id, p?.medicine_id],
    queryFn: () => api<{ items: Txn[]; total: number }>(`/inventory/transactions${qs({ ...ref, limit: 15 })}`),
    enabled,
  });
  const [count, setCount] = useState("");
  const [adjust, setAdjust] = useState(false);
  const [reason, setReason] = useState("Physical count");
  const [issueQty, setIssueQty] = useState("");
  const [msg, setMsg] = useState<{ tone: "ok" | "danger"; text: string } | null>(null);

  useEffect(() => {
    setCount("");
    setIssueQty("");
    setMsg(null);
    setAdjust(false);
  }, [p]);

  const refresh = () =>
    qc.invalidateQueries({
      predicate: (q) =>
        ["inventory", "inventory-summary", "batches", "txns", "dashboard"].includes(String(q.queryKey[0])),
    });
  const reconcile = useMutation({
    mutationFn: () =>
      api<{ variance: number; confidence: { score: number } }>("/inventory/reconcile", {
        method: "POST",
        body: {
          ...ref,
          counted_quantity: Number(count),
          apply_adjustment: adjust,
          reason,
        },
      }),
    onSuccess: (r) => {
      setMsg({
        tone: "ok",
        text: `Count recorded. Variance vs ledger: ${r.variance}. New confidence: ${r.confidence.score}/100.`,
      });
      refresh();
    },
    onError: (e) => setMsg({ tone: "danger", text: e.message }),
  });
  const issue = useMutation({
    mutationFn: () =>
      api("/inventory/issues", {
        method: "POST",
        body: {
          ...ref,
          quantity: Number(issueQty),
          reason: "Dispensed",
        },
        idempotencyKey: newKey(),
      }),
    onSuccess: () => {
      setMsg({ tone: "ok", text: `Issued ${issueQty} units using FEFO.` });
      setIssueQty("");
      refresh();
    },
    onError: (e) => setMsg({ tone: "danger", text: e.message }),
  });
  const quarantine = useMutation({
    mutationFn: (b: Batch) =>
      api(`/inventory/batches/${b.id}/status`, {
        method: "POST",
        body: {
          quarantine_status: b.quarantine_status === "clear" ? "quarantined" : "clear",
          reason: "Quality check from inventory drawer",
        },
      }),
    onSuccess: refresh,
    onError: (e) => setMsg({ tone: "danger", text: e.message }),
  });

  return (
    <Dialog open={!!p} onClose={onClose} title={p ? `${p.medicine} · ${p.facility}` : ""}>
      {p && (
        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-2 text-center text-sm">
            {[
              ["Usable", num(p.usable)],
              ["Avg/day", p.avg_daily ?? "—"],
              ["Days of stock", p.days_of_stock ?? "—"],
              ["Safety stock", num(p.safety_stock)],
              ["Shortfall", num(p.shortfall)],
              ["Surplus", num(p.surplus)],
            ].map(([k, v]) => (
              <div key={k as string} className="rounded-lg bg-canvas px-2 py-2">
                <div className="text-xs text-muted">{k}</div>
                <div className="font-semibold tabular-nums">{v}</div>
              </div>
            ))}
          </div>

          <section aria-labelledby="conf-h">
            <h3 id="conf-h" className="mb-2 text-sm font-semibold">
              Data confidence
            </h3>
            <div className="rounded-lg border border-line p-3">
              <ConfidenceMeter score={p.confidence.score} />
              <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                <div>
                  <dt className="text-muted">Freshness (40%)</dt>
                  <dd className="font-semibold">{Math.round(p.confidence.components.freshness * 100)}%</dd>
                </div>
                <div>
                  <dt className="text-muted">Reconciliation (40%)</dt>
                  <dd className="font-semibold">{Math.round(p.confidence.components.reconciliation * 100)}%</dd>
                </div>
                <div>
                  <dt className="text-muted">Completeness (20%)</dt>
                  <dd className="font-semibold">{Math.round(p.confidence.components.completeness * 100)}%</dd>
                </div>
              </dl>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {p.confidence.reasons.length === 0 ? (
                  <Badge tone="ok">No issues found</Badge>
                ) : (
                  p.confidence.reasons.map((r) => (
                    <Badge key={r} tone="warn">
                      {REASON_TEXT[r] ?? r}
                    </Badge>
                  ))
                )}
              </div>
              <p className="mt-2 text-xs text-muted">
                Last physical count:{" "}
                {p.confidence.freshness_hours === null ? "never" : `${p.confidence.freshness_hours} h ago`}
                {p.confidence.variance !== null && ` · variance ${(p.confidence.variance * 100).toFixed(1)}%`}
              </p>
            </div>
          </section>

          <section aria-labelledby="batch-h">
            <h3 id="batch-h" className="mb-2 text-sm font-semibold">
              Batches (FEFO order)
            </h3>
            {batches.isPending ? (
              <Loading rows={3} />
            ) : batches.isError ? (
              <ErrorState error={batches.error} />
            ) : (
              <ul className="space-y-1.5">
                {batches.data.map((b) => (
                  <li
                    key={b.id}
                    className={cx(
                      "flex items-center gap-3 rounded-lg border px-3 py-2 text-sm",
                      b.usable ? "border-line" : "border-dashed border-danger/40 bg-danger-soft/30",
                    )}
                  >
                    <span
                      className={cx(
                        "grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold",
                        b.fefo_rank === 1 ? "bg-teal text-white" : "bg-slate-100 text-muted",
                      )}
                      title={b.fefo_rank ? `FEFO rank ${b.fefo_rank}` : "Not eligible"}
                    >
                      {b.fefo_rank ?? "–"}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{b.batch_number}</span>
                      <span className="block text-xs text-muted">
                        {num(b.available_quantity)} units · exp {date(b.expires_on)} ({b.days_to_expiry}d)
                        {b.supplier ? ` · ${b.supplier}` : ""}
                      </span>
                    </span>
                    {b.block_reason ? (
                      <Badge tone="danger">{b.block_reason.replace("_", " ")}</Badge>
                    ) : b.days_to_expiry <= 30 ? (
                      <Badge tone="warn">near expiry</Badge>
                    ) : (
                      <Badge tone="ok">usable</Badge>
                    )}
                    {can("inventory:write") &&
                      b.quarantine_status !== "recalled" &&
                      b.expires_on > new Date().toISOString().slice(0, 10) && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => quarantine.mutate(b)}
                          loading={quarantine.isPending && quarantine.variables?.id === b.id}
                        >
                          {b.quarantine_status === "clear" ? "Quarantine" : "Release"}
                        </Button>
                      )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

          {can("inventory:reconcile") && (
            <section aria-labelledby="rec-h" className="rounded-lg border border-line p-3">
              <h3 id="rec-h" className="text-sm font-semibold">
                Record physical count
              </h3>
              <p className="mb-2 text-xs text-muted">Ledger on hand (incl. blocked): {num(p.on_hand)} units</p>
              <form
                className="space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (count !== "" && Number(count) >= 0) reconcile.mutate();
                }}
              >
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Counted quantity" htmlFor="count">
                    <input
                      id="count"
                      type="number"
                      min={0}
                      required
                      value={count}
                      onChange={(e) => setCount(e.target.value)}
                      className={inputCls}
                    />
                  </Field>
                  <Field label="Reason" htmlFor="reason">
                    <input
                      id="reason"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      minLength={3}
                      className={inputCls}
                    />
                  </Field>
                </div>
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    className="accent-teal"
                    checked={adjust}
                    onChange={(e) => setAdjust(e.target.checked)}
                  />
                  Post a reasoned adjustment so the ledger matches the count (audited)
                </label>
                <Button type="submit" size="sm" loading={reconcile.isPending}>
                  Save count
                </Button>
              </form>
            </section>
          )}

          {can("inventory:write") && (
            <section aria-labelledby="iss-h" className="rounded-lg border border-line p-3">
              <h3 id="iss-h" className="mb-2 text-sm font-semibold">
                Issue stock (FEFO)
              </h3>
              <form
                className="flex items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (Number(issueQty) > 0) issue.mutate();
                }}
              >
                <Field label="Quantity" htmlFor="issue-qty">
                  <input
                    id="issue-qty"
                    type="number"
                    min={1}
                    max={p.usable}
                    required
                    value={issueQty}
                    onChange={(e) => setIssueQty(e.target.value)}
                    className={inputCls}
                  />
                </Field>
                <Button type="submit" size="md" variant="secondary" loading={issue.isPending}>
                  Issue
                </Button>
              </form>
            </section>
          )}

          <section aria-labelledby="led-h">
            <h3 id="led-h" className="mb-2 text-sm font-semibold">
              Stock ledger
            </h3>
            {txns.isPending ? (
              <Loading rows={4} />
            ) : txns.isError ? (
              <ErrorState error={txns.error} />
            ) : (
              <table className="w-full text-xs">
                <caption className="sr-only">Recent stock transactions</caption>
                <thead className="text-left text-muted">
                  <tr>
                    <th scope="col" className="py-1">
                      When
                    </th>
                    <th scope="col">Type</th>
                    <th scope="col" className="text-right">
                      Δ units
                    </th>
                    <th scope="col" className="pl-2">
                      Batch / reason
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {txns.data.items.map((t) => (
                    <tr key={t.id} className="border-t border-line/60">
                      <td className="py-1.5">{date(t.occurred_at)}</td>
                      <td className="capitalize">{t.type.replace("_", " ")}</td>
                      <td
                        className={cx(
                          "text-right font-semibold tabular-nums",
                          t.quantity_delta < 0 ? "text-danger" : "text-success",
                        )}
                      >
                        {t.quantity_delta > 0 ? `+${t.quantity_delta}` : t.quantity_delta}
                      </td>
                      <td className="pl-2 text-muted">
                        {t.batch_number}
                        {t.reason ? (
                          ` · ${t.reason}`
                        ) : t.type === "adjustment" ? (
                          <span className="text-danger"> · no reason given</span>
                        ) : (
                          ""
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}
    </Dialog>
  );
}
