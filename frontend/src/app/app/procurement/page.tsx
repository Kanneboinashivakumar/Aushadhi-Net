"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardList, Factory, IndianRupee, PackageCheck, ShoppingCart, Truck } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useCan, useMe } from "@/components/AppShell";
import {
  Badge,
  Button,
  Card,
  DemoTag,
  Dialog,
  Empty,
  ErrorState,
  Field,
  inputCls,
  Loading,
  Notice,
  PageHeader,
  RiskBadge,
  Select,
  Stat,
} from "@/components/ui";
import { api, newKey, qs, type Risk } from "@/lib/api";
import { date, inr, num, pct } from "@/lib/format";
import { useFacilities } from "@/lib/queries";

interface Alt {
  supplier_id: string;
  name: string;
  score: number;
  unit_price: number;
  lead_time_days: number;
  min_order_qty: number;
}
interface Rec {
  facility_id: string;
  facility: string;
  medicine_id: string;
  medicine: string;
  ven_class: string;
  risk: Risk;
  usable: number;
  avg_daily: number;
  pipeline_units: number;
  quantity: number;
  reorder_point: number;
  order_up_to: number;
  inventory_position: number;
  supplier: { id: string; name: string; score: number; unit_price: number; lead_time_days: number };
  estimated_cost: number;
  alternatives: Alt[];
}
interface PO {
  id: string;
  po_number: string;
  status: string;
  supplier: { id: string; name: string };
  facility: { id: string; name: string };
  total_amount: number;
  expected_delivery_date: string | null;
  created_at: string;
  created_by: string | null;
  items: { medicine: string; quantity: number; unit_price: number }[];
}
interface Supplier {
  id: string;
  name: string;
  score: number;
  on_time_delivery_rate: number;
  quality_score: number;
  average_lead_time_days: number;
  purchase_orders: number;
}

const statusTone: Record<string, "neutral" | "teal" | "warn" | "ok" | "danger"> = {
  pending_approval: "warn",
  approved: "teal",
  ordered: "teal",
  received: "ok",
  cancelled: "danger",
  draft: "neutral",
};

function ProcurementInner() {
  const params = useSearchParams();
  const qc = useQueryClient();
  const can = useCan();
  const me = useMe();
  const [facility, setFacility] = useState(params.get("facility_id") ?? "");
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ tone: "ok" | "danger"; text: string } | null>(null);
  const [receiving, setReceiving] = useState<PO | null>(null);
  const facs = useFacilities();
  const recs = useQuery({
    queryKey: ["procurement", "recs", facility],
    queryFn: () =>
      api<{ items: Rec[]; assumptions: Record<string, string | number> }>(
        `/procurement/recommendations${qs({ facility_id: facility })}`,
      ),
  });
  const pos = useQuery({ queryKey: ["procurement", "pos"], queryFn: () => api<PO[]>("/purchase-orders?limit=50") });
  const sups = useQuery({ queryKey: ["procurement", "suppliers"], queryFn: () => api<Supplier[]>("/suppliers") });
  const refresh = () => qc.invalidateQueries({ queryKey: ["procurement"] });

  const createPO = useMutation({
    mutationFn: (r: Rec) => {
      const sid = choice[r.facility_id + r.medicine_id] ?? r.supplier.id;
      const alt = r.alternatives.find((a) => a.supplier_id === sid)!;
      return api<PO>("/purchase-orders", {
        method: "POST",
        body: {
          facility_id: r.facility_id,
          supplier_id: sid,
          items: [{ medicine_id: r.medicine_id, quantity: Math.max(r.quantity, alt.min_order_qty) }],
        },
        idempotencyKey: newKey(),
      });
    },
    onSuccess: (po) => {
      setMsg({
        tone: "ok",
        text: `${po.po_number} created and sent for approval (${inr(po.total_amount)}). A different user with approval rights must approve it.`,
      });
      refresh();
    },
    onError: (e) => setMsg({ tone: "danger", text: e.message }),
  });
  const poAction = useMutation({
    mutationFn: ({ po, action, body }: { po: PO; action: "approve" | "status"; body?: unknown }) =>
      action === "approve"
        ? api<PO>(`/purchase-orders/${po.id}/approve`, { method: "POST" })
        : api<PO>(`/purchase-orders/${po.id}/status`, { method: "PATCH", body }),
    onSuccess: (po) => {
      setMsg({ tone: "ok", text: `${po.po_number} is now ${po.status.replace("_", " ")}.` });
      setReceiving(null);
      refresh();
    },
    onError: (e) => setMsg({ tone: "danger", text: e.message }),
  });

  const items = recs.data?.items ?? [];
  const spend = items.reduce((a, r) => a + r.estimated_cost, 0);
  return (
    <>
      <PageHeader
        crumb="Procurement"
        title="Procurement Planning"
        description="Demand-based reorder plan, supplier comparison and purchase-order lifecycle with approval."
        actions={<DemoTag />}
      />
      {msg && (
        <div className="anim-fade mb-4" role="status">
          <Notice tone={msg.tone}>{msg.text}</Notice>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          icon={<ClipboardList />}
          value={recs.data ? items.length : "…"}
          label="Reorder recommendations"
          hint="Below reorder point after pipeline"
        />
        <Stat
          icon={<IndianRupee />}
          value={recs.data ? inr(spend) : "…"}
          label="Estimated spend"
          hint="Best-scored supplier quotes"
        />
        <Stat
          icon={<Truck />}
          value={
            pos.data
              ? pos.data.filter((p) => ["pending_approval", "approved", "ordered"].includes(p.status)).length
              : "…"
          }
          label="Open purchase orders"
          hint="Counted in the pipeline"
        />
        <Stat icon={<Factory />} value={sups.data?.length ?? "…"} label="Suppliers" hint="Scored on reliability" />
      </div>

      <Card
        className="mt-4"
        title="Purchasing plan"
        subtitle={
          recs.data ? `${recs.data.assumptions.policy}. Pipeline = ${recs.data.assumptions.pipeline}.` : undefined
        }
        icon={<ShoppingCart />}
        action={
          <Select
            id="pr-fac"
            label="Facility"
            value={facility}
            onChange={setFacility}
            options={[
              { value: "", label: "All facilities" },
              ...(facs.data ?? []).map((f) => ({ value: f.id, label: f.name })),
            ]}
            className="w-56"
          />
        }
        bodyClass="p-0"
      >
        {recs.isError ? (
          <div className="p-4">
            <ErrorState error={recs.error} onRetry={() => recs.refetch()} />
          </div>
        ) : !recs.data ? (
          <div className="p-4">
            <Loading rows={6} />
          </div>
        ) : items.length === 0 ? (
          <div className="p-4">
            <Empty title="No reorders needed">
              Every position is above its reorder point once open orders and inbound transfers are counted.
            </Empty>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] text-sm">
              <caption className="sr-only">Recommended purchase quantities</caption>
              <thead className="bg-canvas text-left text-xs text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2.5">
                    Medicine
                  </th>
                  <th scope="col">Facility</th>
                  <th scope="col">Risk</th>
                  <th scope="col" className="text-right">
                    Usable + pipeline
                  </th>
                  <th scope="col" className="text-right">
                    Reorder pt / up-to
                  </th>
                  <th scope="col" className="text-right">
                    Order qty
                  </th>
                  <th scope="col" className="pl-4">
                    Supplier (score · price · lead)
                  </th>
                  <th scope="col" className="text-right">
                    Est. cost
                  </th>
                  <th scope="col" className="pr-4 text-right">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((r) => {
                  const k = r.facility_id + r.medicine_id;
                  const sid = choice[k] ?? r.supplier.id;
                  const alt = r.alternatives.find((a) => a.supplier_id === sid)!;
                  const q = Math.max(r.quantity, alt.min_order_qty);
                  return (
                    <tr key={k} className="border-t border-line/70 hover:bg-teal-soft/25">
                      <th scope="row" className="px-4 py-2.5 text-left font-medium">
                        {r.medicine}
                        {r.ven_class === "vital" && <span className="ml-1 text-xs text-danger">Vital</span>}
                      </th>
                      <td>{r.facility}</td>
                      <td>
                        <RiskBadge risk={r.risk} />
                      </td>
                      <td className="text-right tabular-nums">
                        {num(r.usable)} + {num(r.pipeline_units)}
                      </td>
                      <td className="text-right tabular-nums">
                        {num(r.reorder_point)} / {num(r.order_up_to)}
                      </td>
                      <td className="text-right font-semibold tabular-nums">{num(q)}</td>
                      <td className="pl-4">
                        <label className="sr-only" htmlFor={`sup-${k}`}>
                          Supplier for {r.medicine} at {r.facility}
                        </label>
                        <select
                          id={`sup-${k}`}
                          value={sid}
                          onChange={(e) => setChoice({ ...choice, [k]: e.target.value })}
                          className="h-8 max-w-[260px] rounded-md border border-line bg-white px-2 text-xs"
                        >
                          {r.alternatives.map((a) => (
                            <option key={a.supplier_id} value={a.supplier_id}>
                              {a.name} · {Math.round(a.score * 100)} · ₹{a.unit_price} · {a.lead_time_days}d
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="text-right tabular-nums">{inr(q * alt.unit_price)}</td>
                      <td className="pr-4 text-right">
                        {can("procurement:write") ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => createPO.mutate(r)}
                            loading={createPO.isPending && createPO.variables === r}
                          >
                            Create PO
                          </Button>
                        ) : (
                          <span className="text-xs text-muted">No permission</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.5fr_1fr]">
        <Card
          title="Purchase orders"
          subtitle="Lifecycle: pending approval → approved → ordered → received"
          icon={<PackageCheck />}
          bodyClass="p-0"
        >
          {pos.isError ? (
            <div className="p-4">
              <ErrorState error={pos.error} />
            </div>
          ) : !pos.data ? (
            <div className="p-4">
              <Loading rows={4} />
            </div>
          ) : pos.data.length === 0 ? (
            <div className="p-4">
              <Empty title="No purchase orders yet" />
            </div>
          ) : (
            <ul className="divide-y divide-line/70">
              {pos.data.map((po) => (
                <li key={po.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      {po.po_number} <Badge tone={statusTone[po.status]}>{po.status.replace("_", " ")}</Badge>
                    </p>
                    <p className="text-xs text-muted">
                      {po.facility.name} · {po.supplier.name} ·{" "}
                      {po.items.map((i) => `${num(i.quantity)} × ${i.medicine}`).join(", ")} · {inr(po.total_amount)} ·
                      due {date(po.expected_delivery_date)}
                    </p>
                  </div>
                  <div className="flex gap-1.5">
                    {po.status === "pending_approval" && can("procurement:approve") && (
                      <Button
                        size="sm"
                        onClick={() => poAction.mutate({ po, action: "approve" })}
                        disabled={po.created_by === me.id}
                        title={po.created_by === me.id ? "Four-eyes rule: creator cannot approve" : undefined}
                      >
                        Approve
                      </Button>
                    )}
                    {po.status === "approved" && can("procurement:write") && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => poAction.mutate({ po, action: "status", body: { status: "ordered" } })}
                      >
                        Mark ordered
                      </Button>
                    )}
                    {po.status === "ordered" && can("procurement:write") && (
                      <Button size="sm" onClick={() => setReceiving(po)}>
                        Receive
                      </Button>
                    )}
                    {["pending_approval", "approved", "ordered"].includes(po.status) && can("procurement:write") && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          poAction.mutate({
                            po,
                            action: "status",
                            body: { status: "cancelled", reason: "Cancelled from procurement page" },
                          })
                        }
                      >
                        Cancel
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card
          title="Supplier reliability"
          subtitle="Score = 0.5 on-time + 0.3 quality + 0.2 lead time"
          icon={<Factory />}
        >
          {!sups.data ? (
            <Loading rows={5} />
          ) : (
            <ul className="space-y-3">
              {sups.data.map((s) => (
                <li key={s.id} className="text-sm">
                  <div className="flex justify-between gap-2">
                    <span className="font-medium">{s.name}</span>
                    <span className="font-semibold tabular-nums">{Math.round(s.score * 100)}</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-teal transition-[width] duration-700"
                      style={{ width: `${s.score * 100}%` }}
                    />
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    On-time {pct(s.on_time_delivery_rate)} · quality {pct(s.quality_score)} · lead{" "}
                    {s.average_lead_time_days}d · {s.purchase_orders} POs
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Dialog
        open={!!receiving}
        onClose={() => setReceiving(null)}
        title={`Receive ${receiving?.po_number ?? ""}`}
        variant="modal"
      >
        {receiving && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              const exp = new FormData(e.currentTarget).get("exp") as string;
              poAction.mutate({ po: receiving, action: "status", body: { status: "received", expires_on: exp } });
            }}
          >
            <p className="text-sm text-muted">
              Creates a batch per line at {receiving.facility.name} and posts receipt transactions to the ledger.
            </p>
            <Field label="Batch expiry date (from supplier certificate)" htmlFor="exp">
              <input
                id="exp"
                name="exp"
                type="date"
                required
                min={new Date(Date.now() + 86400000).toISOString().slice(0, 10)}
                className={inputCls}
              />
            </Field>
            {poAction.isError && <Notice tone="danger">{poAction.error.message}</Notice>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setReceiving(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={poAction.isPending}>
                Confirm receipt
              </Button>
            </div>
          </form>
        )}
      </Dialog>
    </>
  );
}

export default function ProcurementPage() {
  return (
    <Suspense fallback={<Loading rows={8} />}>
      <ProcurementInner />
    </Suspense>
  );
}
