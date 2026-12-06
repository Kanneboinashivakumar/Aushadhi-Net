"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDownUp,
  Boxes,
  CalendarClock,
  Download,
  PackagePlus,
  RotateCcw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { useCan, useMe } from "@/components/AppShell";
import { GroupedBars } from "@/components/charts";
import {
  Button,
  Card,
  ConfidenceMeter,
  cx,
  DemoTag,
  Empty,
  ErrorState,
  inputCls,
  Loading,
  Notice,
  PageHeader,
  RiskBadge,
  Select,
  Stat,
  Tabs,
} from "@/components/ui";
import { API_BASE, api, qs, type Position } from "@/lib/api";
import { date, num } from "@/lib/format";
import { useFacilities } from "@/lib/queries";
import { ExpiryRescue } from "./_components/ExpiryRescue";
import { PositionDrawer } from "./_components/PositionDrawer";
import { ReceiptDialog } from "./_components/ReceiptDialog";

interface Page {
  items: Position[];
  total: number;
  limit: number;
  offset: number;
}
interface Summary {
  usable_units: number;
  positions: number;
  medicines: number;
  low_stock: number;
  near_expiry_batches: number;
  low_confidence: number;
  blocked_units: Record<string, number>;
  expiry_timeline: { month: string; units: number }[];
  categories: string[];
}
const LIMIT = 15;

function InventoryInner() {
  const params = useSearchParams();
  const can = useCan();
  const me = useMe();
  const [tab, setTab] = useState<"stock" | "expiry" | "verify">(
    params.get("low_confidence") ? "verify" : params.get("tab") === "expiry" ? "expiry" : "stock",
  );
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [f, setF] = useState({
    facility_id: params.get("facility_id") ?? "",
    medicine_id: params.get("medicine_id") ?? "",
    category: "",
    risk: "",
    sort: "risk",
    order: "asc",
  });
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<Position | null>(null);
  const [receiptOpen, setReceiptOpen] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setQ(search);
      setOffset(0);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  const facs = useFacilities();
  const summary = useQuery({ queryKey: ["inventory-summary"], queryFn: () => api<Summary>("/inventory/summary") });
  const lowConf = tab === "verify";
  const list = useQuery({
    queryKey: ["inventory", f, q, offset, lowConf],
    queryFn: () =>
      api<Page>(`/inventory${qs({ ...f, q, limit: LIMIT, offset, low_confidence: lowConf ? true : undefined })}`),
    placeholderData: keepPreviousData,
  });

  // Deep link: ?open=1 opens the drawer for the first match, once.
  const deepLinked = useRef(false);
  useEffect(() => {
    const first = list.data?.items[0];
    if (deepLinked.current || !params.get("open") || !first) return;
    deepLinked.current = true;
    setOpen(first);
  }, [params, list.data]);

  const setFilter = (k: keyof typeof f) => (v: string) => {
    setF({ ...f, [k]: v });
    setOffset(0);
  };
  const sortBy = (key: string) =>
    setF({ ...f, sort: key, order: f.sort === key && f.order === "asc" ? "desc" : "asc" });
  const s = summary.data;

  return (
    <>
      <PageHeader
        crumb="Inventory"
        title="Inventory Management"
        description="Batch-level stock, FEFO, ledger reconciliation and data-confidence across your facilities."
        actions={
          <>
            <DemoTag />
            {can("reports:export") && (
              <a
                href={`${API_BASE}/inventory/export.csv`}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-white px-4 text-sm font-medium hover:border-teal"
              >
                <Download className="size-4" aria-hidden /> Download CSV
              </a>
            )}
            {can("inventory:write") && (
              <Button onClick={() => setReceiptOpen(true)}>
                <PackagePlus className="size-4" aria-hidden /> Receive stock
              </Button>
            )}
          </>
        }
      />
      {me.facility && (
        <p className="-mt-3 mb-4 text-xs text-muted">Scope: {me.facility.name} only (facility-scoped role).</p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {s ? (
          <>
            <Stat
              icon={<Boxes />}
              value={num(s.usable_units)}
              label="Usable units"
              hint={`${s.medicines} medicines · ${s.positions} stock positions`}
            />
            <Stat
              icon={<AlertTriangle />}
              tone="danger"
              value={s.low_stock}
              label="High / critical risk"
              hint="Usable < lead-time demand + safety stock"
            />
            <Stat
              icon={<CalendarClock />}
              tone="warn"
              value={s.near_expiry_batches}
              label="Batches expiring ≤ 30 days"
              hint={`${num(Object.values(s.blocked_units).reduce((a, b) => a + b, 0))} units blocked (expired/quarantine/recall)`}
            />
            <Stat
              icon={<ShieldCheck />}
              tone={s.low_confidence ? "warn" : "ok"}
              value={s.low_confidence}
              label="Need physical verification"
              hint="Data-confidence below threshold"
            />
          </>
        ) : (
          Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-[84px]" />)
        )}
      </div>

      <div className="mt-5">
        <Tabs
          label="Inventory views"
          value={tab}
          onChange={(t) => {
            setTab(t);
            setOffset(0);
          }}
          tabs={[
            { id: "stock", label: "Stock overview" },
            { id: "expiry", label: "Expiry & FEFO" },
            { id: "verify", label: "Verification", count: s?.low_confidence },
          ]}
        />
      </div>

      {tab === "expiry" ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
          <div className="lg:col-span-2">
            <ExpiryRescue />
          </div>
          <Card
            title="Usable units by expiry month"
            subtitle="Next 12 months · FEFO issues the earliest month first"
            icon={<CalendarClock />}
          >
            {s ? (
              <GroupedBars
                data={s.expiry_timeline}
                x="month"
                series={[{ key: "units", name: "Usable units expiring", color: "#087f78" }]}
              />
            ) : (
              <div className="skeleton h-60" />
            )}
          </Card>
          <Card title="Blocked from use" subtitle="Never issued or transferred" icon={<AlertTriangle />}>
            {s ? (
              <ul className="space-y-3 text-sm">
                {Object.entries(s.blocked_units).map(([k, v]) => (
                  <li key={k} className="flex items-center justify-between rounded-lg bg-canvas px-3 py-2.5">
                    <span className="capitalize">{k === "storage" ? "Storage excursion" : k}</span>
                    <span className="font-semibold tabular-nums">{num(v)} units</span>
                  </li>
                ))}
                <li className="text-xs text-muted">
                  FEFO rule: earliest-expiring eligible batch first; expired, quarantined, recalled and
                  storage-excursion batches are excluded.
                </li>
              </ul>
            ) : (
              <Loading />
            )}
          </Card>
        </div>
      ) : (
        <div className="mt-4 rounded-[--radius-card] border border-line bg-white">
          <div className="grid gap-3 border-b border-line p-4 md:grid-cols-[1.4fr_1fr_1fr_1fr_auto]">
            <div>
              <label htmlFor="inv-search" className="mb-1 block text-xs font-semibold text-muted">
                Search
              </label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
                  aria-hidden
                />
                <input
                  id="inv-search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Medicine or facility (e.g. Paracetamol)"
                  className={`${inputCls} pl-9`}
                />
              </div>
            </div>
            <Select
              id="inv-fac"
              label="Facility"
              value={f.facility_id}
              onChange={setFilter("facility_id")}
              options={[
                { value: "", label: "All facilities" },
                ...(facs.data ?? []).map((x) => ({ value: x.id, label: x.name })),
              ]}
            />
            <Select
              id="inv-cat"
              label="Category"
              value={f.category}
              onChange={setFilter("category")}
              options={[
                { value: "", label: "All categories" },
                ...(s?.categories ?? []).map((c) => ({ value: c, label: c })),
              ]}
            />
            <Select
              id="inv-risk"
              label="Risk"
              value={f.risk}
              onChange={setFilter("risk")}
              options={[
                { value: "", label: "All risk levels" },
                { value: "critical", label: "Critical" },
                { value: "high", label: "High" },
                { value: "medium", label: "Medium" },
                { value: "low", label: "OK" },
                { value: "unknown", label: "No demand data" },
              ]}
            />
            <div className="flex items-end">
              <Button
                variant="secondary"
                onClick={() => {
                  setF({ facility_id: "", medicine_id: "", category: "", risk: "", sort: "risk", order: "asc" });
                  setSearch("");
                }}
              >
                <RotateCcw className="size-4" aria-hidden /> Reset
              </Button>
            </div>
          </div>
          {lowConf && (
            <div className="px-4 pt-4">
              <Notice tone="warn">
                These positions fall below the confidence threshold. Transfers involving them require confirmed physical
                verification. Open a row to reconcile.
              </Notice>
            </div>
          )}
          {list.isError ? (
            <div className="p-4">
              <ErrorState error={list.error} onRetry={() => list.refetch()} />
            </div>
          ) : !list.data ? (
            <div className="p-4">
              <Loading rows={8} />
            </div>
          ) : list.data.items.length === 0 ? (
            <div className="p-4">
              <Empty title="No stock positions match these filters" />
            </div>
          ) : (
            <div className={cx("overflow-x-auto transition-opacity", list.isFetching && "opacity-70")}>
              <table className="w-full min-w-[920px] text-sm">
                <caption className="sr-only">
                  Stock positions — select a medicine to see batches, ledger and verification
                </caption>
                <thead className="bg-canvas text-left text-xs text-muted">
                  <tr>
                    {[
                      ["medicine", "Medicine"],
                      [null, "Facility"],
                      ["usable", "Usable"],
                      ["days_of_stock", "Days of stock"],
                      [null, "Safety stock"],
                      ["expiry", "Nearest expiry"],
                      ["confidence", "Confidence"],
                      ["risk", "Status"],
                    ].map(([k, label]) => (
                      <th
                        key={label}
                        scope="col"
                        className="px-4 py-2.5 font-semibold"
                        aria-sort={k && f.sort === k ? (f.order === "asc" ? "ascending" : "descending") : undefined}
                      >
                        {k ? (
                          <button onClick={() => sortBy(k)} className="inline-flex items-center gap-1 hover:text-ink">
                            {label} <ArrowDownUp className="size-3" aria-hidden />
                          </button>
                        ) : (
                          label
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((r) => (
                    <tr
                      key={r.facility_id + r.medicine_id}
                      className="border-t border-line/70 transition-colors hover:bg-teal-soft/30"
                    >
                      <th scope="row" className="px-4 py-2.5 text-left font-medium">
                        <button onClick={() => setOpen(r)} className="text-left hover:text-teal hover:underline">
                          {r.medicine}
                        </button>
                        <span className="block text-xs font-normal text-muted">
                          {r.dosage_form} · {r.category}
                          {r.ven_class === "vital" && <span className="ml-1 font-semibold text-danger">· Vital</span>}
                        </span>
                      </th>
                      <td className="px-4">{r.facility}</td>
                      <td className="px-4 font-semibold tabular-nums">
                        {num(r.usable)}
                        {r.blocked > 0 && (
                          <span className="block text-xs font-normal text-muted">+{num(r.blocked)} blocked</span>
                        )}
                      </td>
                      <td className="px-4 tabular-nums">{r.days_of_stock ?? "—"}</td>
                      <td className="px-4 tabular-nums">{num(r.safety_stock)}</td>
                      <td className="px-4">{date(r.nearest_expiry)}</td>
                      <td className="px-4">
                        <ConfidenceMeter score={r.confidence.score} reasons={r.confidence.reasons} />
                      </td>
                      <td className="px-4">
                        <RiskBadge risk={r.risk} />
                        {r.requires_verification && (
                          <span className="mt-1 block text-[11px] font-semibold text-warning">Verify count</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {list.data && list.data.total > LIMIT && (
            <nav
              aria-label="Pagination"
              className="flex items-center justify-between border-t border-line px-4 py-3 text-sm"
            >
              <span className="text-muted">
                Showing {offset + 1}–{Math.min(offset + LIMIT, list.data.total)} of {list.data.total}
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - LIMIT))}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={offset + LIMIT >= list.data.total}
                  onClick={() => setOffset(offset + LIMIT)}
                >
                  Next
                </Button>
              </div>
            </nav>
          )}
        </div>
      )}

      <PositionDrawer position={open} onClose={() => setOpen(null)} />
      <ReceiptDialog open={receiptOpen} onClose={() => setReceiptOpen(false)} facilities={facs.data ?? []} />
    </>
  );
}

export default function InventoryPage() {
  return (
    <Suspense fallback={<Loading rows={8} />}>
      <InventoryInner />
    </Suspense>
  );
}
