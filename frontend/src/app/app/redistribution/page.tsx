"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  ArrowRightLeft,
  Check,
  CircleSlash,
  PackageCheck,
  Plus,
  Route,
  Sparkles,
  Truck,
  X,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useCan } from "@/components/AppShell";
import { LeafletMap, type MapLine, type MapPoint } from "@/components/map";
import {
  Badge,
  Button,
  Card,
  cx,
  DemoTag,
  Dialog,
  Empty,
  ErrorState,
  Field,
  inputCls,
  Loading,
  Notice,
  PageHeader,
  Stat,
  Tabs,
} from "@/components/ui";
import { api, ApiError, newKey, qs, type Constraints, type Proposal } from "@/lib/api";
import { ago, date, num } from "@/lib/format";
import { useFacilities, useMedicines } from "@/lib/queries";

interface Summary {
  open_proposals: number;
  units_reallocatable: number;
  active_transfers: number;
  completed_transfers: number;
  shortfall_units: number;
  shortfall_covered_pct: number;
  transfer_fulfilment_pct: number | null;
}
type TabId = "proposed" | "active" | "history";
const TAB_STATUS: Record<TabId, string> = {
  proposed: "proposed",
  active: "approved,in_transit",
  history: "received,rejected,cancelled",
};
const prioTone = { high: "danger", medium: "warn", low: "neutral" } as const;
const VIOLATION_TEXT: Record<string, string> = {
  SAME_FACILITY: "Source and destination are the same",
  BELOW_MIN_TRANSFER_QTY: "Below minimum transfer quantity",
  DONOR_BELOW_SAFETY_FLOOR: "Donor would fall below its safety floor",
  EXCEEDS_RECIPIENT_NEED: "Exceeds recipient's validated shortfall",
  EXCEEDS_RECIPIENT_USE_BEFORE_EXPIRY: "Recipient would not use this much before it expires",
  EXCEEDS_PROJECTED_WASTE: "More than the donor's projected waste",
  INSUFFICIENT_ELIGIBLE_BATCHES: "Not enough eligible (FEFO, shelf-life) batches",
  DISTANCE_EXCEEDS_LIMIT: "Distance exceeds transport limit",
  COLD_CHAIN_INCOMPATIBLE: "Cold-chain capability missing",
  DONOR_LOW_CONFIDENCE: "Donor stock data confidence too low",
};

const BINDING_LABEL: Record<string, string> = {
  donor_floor: "Donor safety floor",
  recipient_need: "Recipient need",
  eligible_batches: "Eligible batches (FEFO)",
};

function ConstraintList({ c, qty }: { c: Constraints; qty: number }) {
  const rows: [boolean, string, string][] = [
    [
      c.donor_after_transfer >= c.donor_floor,
      "Donor safety floor",
      `${num(c.donor_usable)} − ${num(qty)} = ${num(c.donor_after_transfer)} ≥ floor ${num(c.donor_floor)} (lead-time demand + safety stock ${num(c.donor_safety_stock)})`,
    ],
    c.rescue
      ? [
          qty <= c.rescue.recipient_capacity && qty <= c.rescue.projected_waste,
          "Recipient need",
          `${num(qty)} ≤ ${num(c.rescue.recipient_capacity)} units the recipient will use before ${date(c.rescue.at_risk_expiry)}, and ≤ ${num(c.rescue.projected_waste)} units projected to expire unused at the donor`,
        ]
      : [
          qty <= c.recipient_shortfall,
          "Recipient need",
          `${num(qty)} ≤ validated shortfall ${num(c.recipient_shortfall)} (has ${c.recipient_days_of_stock ?? "—"} days of stock)`,
        ],
    [
      qty <= c.eligible_donor_units,
      "Eligible batches (FEFO)",
      `${num(c.eligible_donor_units)} units with ≥ ${c.min_remaining_shelf_days} days shelf life after transit`,
    ],
    [
      !c.violations.includes("DISTANCE_EXCEEDS_LIMIT"),
      "Transport feasibility",
      `${c.distance_km} km straight-line · ~${c.transit_days} day transit (schematic)`,
    ],
    [
      !c.violations.includes("COLD_CHAIN_INCOMPATIBLE"),
      "Storage / cold chain",
      c.cold_chain_required ? "Cold chain required — both sites capable" : "Room temperature",
    ],
    [
      !c.violations.includes("DONOR_LOW_CONFIDENCE"),
      "Data confidence",
      `Donor ${c.donor_confidence ?? "—"}/100 · recipient ${c.recipient_confidence ?? "—"}/100`,
    ],
  ];
  return (
    <ul className="space-y-1.5">
      {rows.map(([ok, label, detail]) => (
        <li key={label} className="flex gap-2.5 rounded-lg bg-canvas px-3 py-2 text-[13px]">
          <span
            className={cx(
              "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full",
              ok ? "bg-success text-white" : "bg-danger text-white",
            )}
            aria-label={ok ? "satisfied" : "violated"}
          >
            {ok ? <Check className="size-3" /> : <X className="size-3" />}
          </span>
          <span>
            <span className="font-semibold">{label}</span>
            {c.binding.some((b) => BINDING_LABEL[b] === label) && (
              <span className="ml-1.5">
                <Badge tone="teal">binding</Badge>
              </span>
            )}
            <span className="block text-xs text-muted">{detail}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function RedistributionInner() {
  const params = useSearchParams();
  const qc = useQueryClient();
  const can = useCan();
  const [tab, setTab] = useState<TabId>("proposed");
  const [selectedId, setSelectedId] = useState<string | null>(params.get("proposal"));
  const [manualOpen, setManualOpen] = useState(false);
  const [flash, setFlash] = useState<{ tone: "ok" | "danger" | "info"; text: string } | null>(null);

  const summary = useQuery({
    queryKey: ["redistribution-summary"],
    queryFn: () => api<Summary>("/redistribution/summary"),
  });
  const proposals = useQuery({
    queryKey: ["proposals", tab],
    queryFn: () => api<Proposal[]>(`/redistribution/proposals${qs({ status: TAB_STATUS[tab], limit: 100 })}`),
  });
  const medFilter = params.get("medicine_id");
  const list = useMemo(
    () => (proposals.data ?? []).filter((p) => !medFilter || p.medicine.id === medFilter),
    [proposals.data, medFilter],
  );
  const selected = list.find((p) => p.id === selectedId) ?? null;

  // Deep links (from dashboard/network) may point at a proposal in a different tab.
  const deep = useQuery({
    queryKey: ["proposals", "all"],
    queryFn: () => api<Proposal[]>("/redistribution/proposals?limit=100"),
    enabled: !!selectedId && !selected,
  });
  useEffect(() => {
    const p = deep.data?.find((x) => x.id === selectedId);
    if (p)
      setTab(
        p.status === "proposed" ? "proposed" : ["approved", "in_transit"].includes(p.status) ? "active" : "history",
      );
  }, [deep.data, selectedId]);

  const refresh = () =>
    qc.invalidateQueries({
      predicate: (q) =>
        ["proposals", "redistribution-summary", "map", "dashboard", "inventory", "events"].includes(
          String(q.queryKey[0]),
        ),
    });
  const optimise = useMutation({
    mutationFn: () =>
      api<{ proposals: Proposal[]; superseded: number }>("/redistribution/optimise", {
        method: "POST",
        body: medFilter ? { medicine_ids: [medFilter] } : {},
        idempotencyKey: newKey(),
      }),
    onSuccess: (r) => {
      setFlash({
        tone: "ok",
        text: `Optimiser produced ${r.proposals.length} constraint-checked proposals${r.superseded ? ` (superseded ${r.superseded} older)` : ""}. Nothing moves until an authorised user approves.`,
      });
      setTab("proposed");
      setSelectedId(r.proposals[0]?.id ?? null);
      refresh();
    },
    onError: (e) => setFlash({ tone: "danger", text: e.message }),
  });

  const points: MapPoint[] = useMemo(() => {
    const m = new Map<string, MapPoint>();
    for (const p of selected ? [selected] : list) {
      m.set(p.source.id, {
        id: p.source.id,
        lat: p.source.lat,
        lng: p.source.lng,
        color: "#168a68",
        label: "S",
        title: `${p.source.name} — surplus (donor)`,
      });
      m.set(p.destination.id, {
        id: p.destination.id,
        lat: p.destination.lat,
        lng: p.destination.lng,
        color: "#d94848",
        label: "N",
        title: `${p.destination.name} — need (recipient)`,
      });
    }
    return [...m.values()];
  }, [list, selected]);
  const lines: MapLine[] = useMemo(
    () =>
      (selected ? [selected] : list).map((p) => ({
        id: p.id,
        from: [p.source.lat, p.source.lng],
        to: [p.destination.lat, p.destination.lng],
        color: p.id === selectedId ? "#087f78" : "#18b6a3",
        dashed: p.status === "proposed",
        title: `${p.proposed_quantity} × ${p.medicine.name}: ${p.source.name} → ${p.destination.name} (schematic link)`,
      })),
    [list, selected, selectedId],
  );
  const s = summary.data;

  return (
    <>
      <PageHeader
        crumb="Redistribution"
        title="Smart Redistribution"
        description="Optimised, constraint-checked transfers from surplus to shortage. Every transfer needs human approval."
        actions={
          <>
            <DemoTag />
            {can("transfer:propose") && (
              <>
                <Button variant="secondary" onClick={() => setManualOpen(true)}>
                  <Plus className="size-4" aria-hidden /> Transfer request
                </Button>
                <Button onClick={() => optimise.mutate()} loading={optimise.isPending}>
                  <Sparkles className="size-4" aria-hidden /> Generate optimised plan
                </Button>
              </>
            )}
          </>
        }
      />
      {flash && (
        <div className="anim-fade mb-4" role="status">
          <Notice tone={flash.tone}>{flash.text}</Notice>
        </div>
      )}
      {medFilter && (
        <p className="-mt-2 mb-3 text-xs text-muted">
          Filtered to one medicine from the risk table. Generating a plan will optimise only that medicine.
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {s ? (
          <>
            <Stat
              icon={<ArrowRightLeft />}
              value={s.open_proposals}
              label="Awaiting approval"
              hint="Optimiser + manual requests"
            />
            <Stat
              icon={<Route />}
              value={num(s.units_reallocatable)}
              label="Units reallocatable"
              hint="From open proposals"
            />
            <Stat
              icon={<Truck />}
              value={s.active_transfers}
              label="Approved / in transit"
              hint={`${s.completed_transfers} completed`}
            />
            <Stat
              icon={<PackageCheck />}
              tone="ok"
              value={`${s.shortfall_covered_pct}%`}
              label="Shortfall covered"
              hint={`of ${num(s.shortfall_units)} units at-risk shortfall (computed)`}
            />
          </>
        ) : (
          Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-[84px]" />)
        )}
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <Card
          title="Donor → recipient map"
          subtitle="S = surplus donor, N = facility in need · straight dashed lines are schematic, not road routes"
          icon={<Route />}
          bodyClass="p-0"
        >
          <div className="h-[420px] overflow-hidden rounded-b-[--radius-card]">
            <LeafletMap points={points} lines={lines} selectedId={null} onSelect={() => undefined} />
          </div>
        </Card>
        <ProposalPanel
          proposal={selected}
          onDone={(t) => {
            setFlash(t);
            refresh();
          }}
        />
      </div>

      <div className="mt-4 rounded-[--radius-card] border border-line bg-white">
        <div className="px-4 pt-2">
          <Tabs
            label="Transfer lists"
            value={tab}
            onChange={(t) => {
              setTab(t);
              setSelectedId(null);
            }}
            tabs={[
              { id: "proposed", label: "Proposals (ranked)" },
              { id: "active", label: "Approved & in transit" },
              { id: "history", label: "History" },
            ]}
          />
        </div>
        {proposals.isError ? (
          <div className="p-4">
            <ErrorState error={proposals.error} onRetry={() => proposals.refetch()} />
          </div>
        ) : !proposals.data ? (
          <div className="p-4">
            <Loading rows={5} />
          </div>
        ) : list.length === 0 ? (
          <div className="p-4">
            <Empty title={tab === "proposed" ? "No proposals awaiting review" : "Nothing here yet"}>
              {tab === "proposed" && "Use “Generate optimised plan” to match current surplus to shortages."}
            </Empty>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <caption className="sr-only">Transfer proposals</caption>
              <thead className="bg-canvas text-left text-xs text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2.5">
                    #
                  </th>
                  <th scope="col">Medicine</th>
                  <th scope="col">From (donor)</th>
                  <th scope="col" aria-hidden />
                  <th scope="col">To (recipient)</th>
                  <th scope="col" className="text-right">
                    Quantity
                  </th>
                  <th scope="col" className="pl-4">
                    Priority
                  </th>
                  <th scope="col">Status</th>
                  <th scope="col" className="pr-4 text-right">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((p, i) => (
                  <tr
                    key={p.id}
                    className={cx(
                      "border-t border-line/70 transition-colors",
                      p.id === selectedId ? "bg-teal-soft/50" : "hover:bg-teal-soft/25",
                    )}
                  >
                    <td className="px-4 py-2.5 text-muted">{i + 1}</td>
                    <th scope="row" className="text-left font-medium">
                      {p.medicine.name}
                    </th>
                    <td>
                      {p.source.name}
                      <span className="block text-xs text-muted">
                        after: {num(p.constraints.donor_after_transfer)} (floor {num(p.constraints.donor_floor)})
                      </span>
                    </td>
                    <td>
                      <ArrowRight className="size-4 text-teal" aria-hidden />
                    </td>
                    <td>
                      {p.destination.name}
                      <span className="block text-xs text-muted">
                        {p.constraints.rescue ? "expiry rescue" : `need: ${num(p.constraints.recipient_shortfall)}`}
                      </span>
                    </td>
                    <td className="text-right font-semibold tabular-nums">
                      {num(p.approved_quantity ?? p.proposed_quantity)}
                    </td>
                    <td className="pl-4">
                      <Badge tone={prioTone[p.priority]}>{p.priority}</Badge>
                      {p.requires_verification && (
                        <span className="block text-[11px] font-semibold text-warning">verify first</span>
                      )}
                    </td>
                    <td className="capitalize">
                      {p.status.replace("_", " ")}
                      <span className="block text-[11px] text-muted">
                        {ago(p.received_at ?? p.dispatched_at ?? p.approved_at ?? p.created_at)}
                      </span>
                    </td>
                    <td className="pr-4 text-right">
                      <Button
                        size="sm"
                        variant={p.id === selectedId ? "primary" : "secondary"}
                        onClick={() => setSelectedId(p.id)}
                        aria-label={`Review transfer of ${p.medicine.name} to ${p.destination.name}`}
                      >
                        Review
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ManualTransfer
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        onCreated={(p) => {
          setManualOpen(false);
          setTab("proposed");
          setSelectedId(p.id);
          setFlash({
            tone: "ok",
            text: "Transfer request created. A different authorised user must approve it (four-eyes rule).",
          });
          refresh();
        }}
      />
    </>
  );
}

function ProposalPanel({
  proposal: p,
  onDone,
}: {
  proposal: Proposal | null;
  onDone: (f: { tone: "ok" | "danger"; text: string }) => void;
}) {
  const can = useCan();
  const [qty, setQty] = useState("");
  const [verified, setVerified] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [received, setReceived] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [explanation, setExplanation] = useState<string | null>(null);
  useEffect(() => {
    setQty(p ? String(p.proposed_quantity) : "");
    setReceived(p ? String(p.approved_quantity ?? "") : "");
    setVerified(false);
    setRejecting(false);
    setErr(null);
    setExplanation(null);
  }, [p]);

  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) =>
      api<Proposal>(path, { method: "POST", body: body ?? {} }),
    onSuccess: (r) =>
      onDone({
        tone: "ok",
        text: `Transfer ${r.status.replace("_", " ")}: ${r.medicine.name}, ${r.source.name} → ${r.destination.name}. The event is now in the Live Network feed and audit trail.`,
      }),
    onError: (e) => {
      const d = e instanceof ApiError ? (e.detail as { violations?: string[] } | undefined) : undefined;
      setErr(d?.violations ? `${e.message}: ${d.violations.map((v) => VIOLATION_TEXT[v] ?? v).join("; ")}` : e.message);
    },
  });
  const explain = useMutation({
    mutationFn: () =>
      api<{ text: string; engine: string }>("/assistant/explain", {
        method: "POST",
        body: { topic: "proposal", proposal_id: p?.id },
      }),
    onSuccess: (r) =>
      setExplanation(
        `${r.text}\n— ${r.engine.startsWith("gemini") ? r.engine : "deterministic explanation (AI not used)"}`,
      ),
  });

  if (!p)
    return (
      <Card title="Selected transfer plan" icon={<ArrowRightLeft />}>
        <Empty title="Select a proposal to review">
          Constraints, FEFO batch plan and approval controls appear here.
        </Empty>
      </Card>
    );
  const q = Number(qty) || 0;
  return (
    <Card
      title="Selected transfer plan"
      subtitle={p.rationale.origin === "manual" ? "Manual request" : `Optimiser · ${p.rationale.solver ?? ""}`}
      icon={<ArrowRightLeft />}
      action={<Badge tone={prioTone[p.priority]}>{p.priority} priority</Badge>}
    >
      <div key={p.id} className="anim-fade space-y-4">
        <div>
          <p className="text-lg font-semibold">{p.medicine.name}</p>
          <p className="flex flex-wrap items-center gap-1.5 text-sm">
            {p.source.name} <ArrowRight className="size-4 text-teal" aria-hidden /> {p.destination.name}
          </p>
          {p.rationale.summary && <p className="mt-1 text-xs text-muted">{p.rationale.summary}</p>}
        </div>
        <ConstraintList
          c={p.constraints}
          qty={p.status === "proposed" ? q : (p.approved_quantity ?? p.proposed_quantity)}
        />
        {p.constraints.fefo_plan.length > 0 && (
          <div className="text-xs">
            <p className="mb-1 font-semibold">FEFO batch plan</p>
            <ul className="flex flex-wrap gap-1.5">
              {p.constraints.fefo_plan.map((b) => (
                <li key={b.batch_id} className="rounded-md border border-line px-2 py-1">
                  {b.batch_number} · {num(b.quantity)} · exp {b.expires_on}
                </li>
              ))}
            </ul>
          </div>
        )}
        {explanation && (
          <Notice tone="info">
            <span className="whitespace-pre-line">{explanation}</span>
          </Notice>
        )}
        {err && <Notice tone="danger">{err}</Notice>}

        {p.status === "proposed" && can("transfer:approve") && (
          <div className="space-y-3 border-t border-line pt-3">
            <div className="flex items-end gap-2">
              <Field label="Approve quantity" htmlFor="ap-qty" hint={`Max ${num(p.proposed_quantity)}`}>
                <input
                  id="ap-qty"
                  type="number"
                  min={1}
                  max={p.proposed_quantity}
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  className={`${inputCls} w-32`}
                />
              </Field>
              <Button variant="ghost" size="md" onClick={() => explain.mutate()} loading={explain.isPending}>
                Explain
              </Button>
            </div>
            {p.requires_verification && (
              <label className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft p-3 text-[13px]">
                <input
                  type="checkbox"
                  checked={verified}
                  onChange={(e) => setVerified(e.target.checked)}
                  className="mt-0.5 size-4 accent-teal"
                />
                <span>
                  <strong>Low data confidence.</strong> I confirm a physical stock count was verified at the affected
                  facility before approving.
                </span>
              </label>
            )}
            {rejecting ? (
              <form
                className="flex items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  act.mutate({ path: `/redistribution/proposals/${p.id}/reject`, body: { reason } });
                }}
              >
                <Field label="Rejection reason" htmlFor="rej">
                  <input
                    id="rej"
                    required
                    minLength={5}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className={inputCls}
                  />
                </Field>
                <Button type="submit" variant="danger" loading={act.isPending}>
                  Reject
                </Button>
                <Button type="button" variant="ghost" onClick={() => setRejecting(false)}>
                  Cancel
                </Button>
              </form>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() =>
                    act.mutate({
                      path: `/redistribution/proposals/${p.id}/approve`,
                      body: { approved_quantity: q, verification_confirmed: verified },
                    })
                  }
                  loading={act.isPending}
                  disabled={q < 1 || q > p.proposed_quantity || (p.requires_verification && !verified)}
                >
                  <Check className="size-4" aria-hidden /> Approve transfer
                </Button>
                <Button variant="danger" onClick={() => setRejecting(true)}>
                  <CircleSlash className="size-4" aria-hidden /> Reject
                </Button>
              </div>
            )}
          </div>
        )}
        {p.status === "proposed" && !can("transfer:approve") && (
          <Notice tone="info">Your role can view but not approve transfers.</Notice>
        )}
        {p.status === "approved" && can("transfer:execute") && (
          <Button onClick={() => act.mutate({ path: `/transfers/${p.id}/dispatch` })} loading={act.isPending}>
            <Truck className="size-4" aria-hidden /> Mark dispatched
          </Button>
        )}
        {p.status === "in_transit" && can("transfer:execute") && (
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              act.mutate({ path: `/transfers/${p.id}/receive`, body: { received_quantity: Number(received) } });
            }}
          >
            <Field label="Received quantity" htmlFor="rcv">
              <input
                id="rcv"
                type="number"
                min={0}
                max={p.approved_quantity ?? undefined}
                value={received}
                onChange={(e) => setReceived(e.target.value)}
                className={`${inputCls} w-32`}
              />
            </Field>
            <Button type="submit" loading={act.isPending}>
              <PackageCheck className="size-4" aria-hidden /> Confirm receipt
            </Button>
          </form>
        )}
        {p.status === "received" && (
          <Notice tone="ok">
            Received {num(p.received_quantity)} of {num(p.approved_quantity)} units (
            {p.approved_quantity ? Math.round((100 * (p.received_quantity ?? 0)) / p.approved_quantity) : 0}%
            fulfilment).
          </Notice>
        )}
        {p.status === "rejected" && <Notice tone="warn">Rejected: {p.rationale.rejected_reason}</Notice>}
      </div>
    </Card>
  );
}

function ManualTransfer({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (p: Proposal) => void;
}) {
  const meds = useMedicines(open);
  const facs = useFacilities(open);
  const [f, setF] = useState({ medicine_id: "", source_facility_id: "", destination_facility_id: "", quantity: "" });
  const [key] = useState(newKey);
  const ready = f.medicine_id && f.source_facility_id && f.destination_facility_id && Number(f.quantity) > 0;
  const [debounced, setDebounced] = useState(f);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(f), 350);
    return () => clearTimeout(t);
  }, [f]);
  const check = useQuery({
    queryKey: ["transfer-check", debounced],
    queryFn: () =>
      api<{ feasible: boolean; constraints: Constraints }>("/redistribution/check", {
        method: "POST",
        body: { ...debounced, quantity: Number(debounced.quantity) },
      }),
    enabled: open && !!ready && debounced === f,
  });
  const create = useMutation({
    mutationFn: () =>
      api<Proposal>("/redistribution/proposals", {
        method: "POST",
        body: { ...f, quantity: Number(f.quantity) },
        idempotencyKey: key,
      }),
    onSuccess: onCreated,
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.value });
  const facOpts = (facs.data ?? []).map((x) => (
    <option key={x.id} value={x.id}>
      {x.name}
    </option>
  ));
  return (
    <Dialog open={open} onClose={onClose} title="New transfer request">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <Field label="Medicine" htmlFor="m-med">
          <select id="m-med" required value={f.medicine_id} onChange={set("medicine_id")} className={inputCls}>
            <option value="">Select medicine</option>
            {meds.data?.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="From (donor)" htmlFor="m-src">
          <select
            id="m-src"
            required
            value={f.source_facility_id}
            onChange={set("source_facility_id")}
            className={inputCls}
          >
            <option value="">Select donor</option>
            {facOpts}
          </select>
        </Field>
        <Field label="To (recipient)" htmlFor="m-dst">
          <select
            id="m-dst"
            required
            value={f.destination_facility_id}
            onChange={set("destination_facility_id")}
            className={inputCls}
          >
            <option value="">Select recipient</option>
            {facOpts}
          </select>
        </Field>
        <Field label="Quantity" htmlFor="m-qty">
          <input
            id="m-qty"
            type="number"
            min={1}
            required
            value={f.quantity}
            onChange={set("quantity")}
            className={inputCls}
          />
        </Field>
        <div aria-live="polite">
          {ready && check.isFetching && <p className="text-xs text-muted">Checking hard constraints…</p>}
          {check.data && ready && (
            <div className="space-y-2">
              <Notice tone={check.data.feasible ? "ok" : "danger"}>
                {check.data.feasible
                  ? "All hard constraints satisfied."
                  : check.data.constraints.violations.map((v) => VIOLATION_TEXT[v] ?? v).join("; ")}
              </Notice>
              <ConstraintList c={check.data.constraints} qty={Number(f.quantity)} />
            </div>
          )}
        </div>
        {create.isError && <Notice tone="danger">{create.error.message}</Notice>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!check.data?.feasible} loading={create.isPending}>
            Submit for approval
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export default function RedistributionPage() {
  return (
    <Suspense fallback={<Loading rows={8} />}>
      <RedistributionInner />
    </Suspense>
  );
}
