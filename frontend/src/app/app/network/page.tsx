"use client";

import { useQuery } from "@tanstack/react-query";
import { Activity, ArrowRightLeft, Boxes, Clock, List, Map as MapIcon, Radio } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ConnBadge } from "@/components/AppShell";
import { LeafletMap, type MapLine, type MapPoint } from "@/components/map";
import {
  Badge,
  cx,
  DemoTag,
  Empty,
  ErrorState,
  Loading,
  RiskBadge,
  Select,
  statusColor,
  StatusPill,
  Tabs,
} from "@/components/ui";
import { api, qs, type FacilitySummary, type NetEvent, type Position, type Proposal } from "@/lib/api";
import { ago, EVENT_LABEL, eventText, num, time } from "@/lib/format";
import { TYPE_LABEL, TYPE_LETTER } from "@/lib/facility";
import { useMedicines } from "@/lib/queries";
import { useLive } from "@/lib/live";

interface MapData {
  facilities: FacilitySummary[];
  transfers: Proposal[];
  last_event_at: string | null;
  server_time: string;
  mode: string;
  simulator: { enabled: boolean; interval_seconds: number };
  districts: string[];
}
interface FacilityDetail extends FacilitySummary {
  positions: (Position & { ven_class: string })[];
  events: NetEvent[];
}

const lineColor: Record<string, string> = {
  proposed: "#18b6a3",
  approved: "#087f78",
  in_transit: "#0b2634",
  dispatched: "#0b2634",
};

export default function LiveNetwork() {
  const live = useLive();
  const [f, setF] = useState({ district: "", type: "", status: "", medicine_id: "", active_transfers: true });
  const [view, setView] = useState<"map" | "list">("map");
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<"facility" | "events" | "transfers">("events");

  const meds = useMedicines();
  const map = useQuery({
    queryKey: ["map", f],
    queryFn: () => api<MapData>(`/network/map${qs(f)}`),
    placeholderData: (p) => p,
  });
  const events = useQuery({ queryKey: ["events"], queryFn: () => api<NetEvent[]>("/network/events?limit=40") });
  const detail = useQuery({
    queryKey: ["facility", selected],
    queryFn: () => api<FacilityDetail>(`/facilities/${selected}`),
    enabled: !!selected,
  });

  const data = map.data;
  const points: MapPoint[] = useMemo(
    () =>
      (data?.facilities ?? []).map((x) => ({
        id: x.id,
        lat: x.lat,
        lng: x.lng,
        color: statusColor[x.status],
        label: TYPE_LETTER[x.facility_type] ?? "F",
        title: `${x.name} — ${x.status.replace("_", " ")}, ${x.coverage_pct}% coverage`,
        size: x.facility_type === "district_hospital" ? 32 : 26,
      })),
    [data],
  );
  const lines: MapLine[] = useMemo(
    () =>
      (data?.transfers ?? []).map((t) => ({
        id: t.id,
        from: [t.source.lat, t.source.lng],
        to: [t.destination.lat, t.destination.lng],
        color: lineColor[t.status] ?? "#087f78",
        dashed: t.status === "proposed",
        title: `${t.status.replace("_", " ")}: ${t.approved_quantity ?? t.proposed_quantity} × ${t.medicine.name} (${t.source.name} → ${t.destination.name}) — schematic link, not a road route`,
      })),
    [data],
  );
  const counts = useMemo(() => {
    const c = { healthy: 0, moderate: 0, at_risk: 0 };
    data?.facilities.forEach((x) => c[x.status]++);
    return c;
  }, [data]);

  const feed = useMemo(() => {
    const seen = new Set<string>();
    return [...live.events, ...(events.data ?? [])]
      .filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
      .slice(0, 40);
  }, [live.events, events.data]);
  const freshIds = new Set(live.events.slice(0, 3).map((e) => e.id));

  const select = (id: string) => {
    setSelected(id);
    setTab("facility");
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-muted">
            Live Network <span aria-hidden>›</span> <span className="text-ink">Network Overview</span>
          </p>
          <h1 className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">
            Healthcare Network
            <span className="inline-flex items-center gap-1.5 rounded-full bg-teal px-2.5 py-0.5 text-xs font-bold text-white">
              <Radio className="size-3.5" aria-hidden /> Live demo network
            </span>
          </h1>
          <p className="mt-1 text-sm text-muted">
            Marker colour is computed from current stock coverage. Updates arrive over WebSocket from backend events
            {data?.simulator.enabled
              ? `; the local demo event simulator generates a dispensing event about every ${data.simulator.interval_seconds}s.`
              : "."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <ConnBadge />
          <span className="inline-flex items-center gap-1 text-muted">
            <Clock className="size-3.5" aria-hidden /> Last backend event:{" "}
            {data?.last_event_at ? `${time(data.last_event_at)} (${ago(data.last_event_at)})` : "—"}
          </span>
          <DemoTag>Synthetic coordinates</DemoTag>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[220px_minmax(0,1fr)_380px]">
        {/* Filter rail */}
        <aside aria-label="Map filters" className="space-y-3 rounded-[--radius-card] border border-line bg-white p-4">
          <Select
            id="f-district"
            label="District"
            value={f.district}
            onChange={(v) => setF({ ...f, district: v })}
            options={[
              { value: "", label: "All districts" },
              ...(data?.districts ?? []).map((d) => ({ value: d, label: d })),
            ]}
          />
          <Select
            id="f-type"
            label="Facility type"
            value={f.type}
            onChange={(v) => setF({ ...f, type: v })}
            options={[
              { value: "", label: "All types" },
              ...Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label })),
            ]}
          />
          <Select
            id="f-status"
            label="Stock status"
            value={f.status}
            onChange={(v) => setF({ ...f, status: v })}
            options={[
              { value: "", label: "All statuses" },
              { value: "healthy", label: "Healthy (≥80%)" },
              { value: "moderate", label: "Moderate (50–79%)" },
              { value: "at_risk", label: "At risk (<50%)" },
            ]}
          />
          <Select
            id="f-med"
            label="Medicine"
            value={f.medicine_id}
            onChange={(v) => setF({ ...f, medicine_id: v })}
            options={[
              { value: "", label: "All medicines" },
              ...(meds.data ?? []).map((m) => ({ value: m.id, label: m.label })),
            ]}
          />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-teal"
              checked={f.active_transfers}
              onChange={(e) => setF({ ...f, active_transfers: e.target.checked })}
            />
            Show active transfers
          </label>
          <div className="border-t border-line pt-3">
            <p className="mb-2 text-xs font-semibold text-muted">Facility status</p>
            <ul className="space-y-1.5 text-sm">
              {(["healthy", "moderate", "at_risk"] as const).map((s) => (
                <li key={s} className="flex justify-between">
                  <StatusPill status={s} />
                  <span className="font-semibold tabular-nums">{counts[s]}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-muted">
              <span className="mr-1 inline-block w-6 border-t-2 border-dashed border-teal-accent align-middle" />{" "}
              proposed · <span className="mr-1 inline-block w-6 border-t-2 border-navy align-middle" /> in transit.
              Lines are schematic, not road routes.
            </p>
          </div>
        </aside>

        {/* Map / list canvas */}
        <section
          aria-label="Network map"
          className="relative min-h-[440px] overflow-hidden rounded-[--radius-card] border border-line bg-white xl:h-[calc(100dvh-210px)]"
        >
          <div
            className="absolute top-3 right-3 z-[500] flex rounded-lg border border-line bg-white p-0.5 shadow-sm"
            role="group"
            aria-label="View"
          >
            {(["map", "list"] as const).map((v) => (
              <button
                key={v}
                onClick={() => setView(v)}
                aria-pressed={view === v}
                className={cx(
                  "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                  view === v ? "bg-teal text-white" : "text-muted hover:text-ink",
                )}
              >
                {v === "map" ? <MapIcon className="size-4" aria-hidden /> : <List className="size-4" aria-hidden />}
                {v === "map" ? "Map" : "List"}
              </button>
            ))}
          </div>
          {map.isError && (
            <div className="p-4">
              <ErrorState error={map.error} onRetry={() => map.refetch()} />
            </div>
          )}
          {view === "map" ? (
            <div className="h-[440px] xl:h-full">
              <LeafletMap points={points} lines={lines} selectedId={selected} onSelect={select} />
            </div>
          ) : (
            <div className="h-full overflow-auto p-3 pt-14">
              <table className="w-full text-sm">
                <caption className="sr-only">Facilities and computed stock status</caption>
                <thead className="text-left text-xs text-muted">
                  <tr className="border-b border-line">
                    <th scope="col" className="py-2 pr-3">
                      Facility
                    </th>
                    <th scope="col" className="pr-3">
                      District
                    </th>
                    <th scope="col" className="pr-3">
                      Status
                    </th>
                    <th scope="col" className="pr-3">
                      Coverage
                    </th>
                    <th scope="col" className="pr-3">
                      Critical/High
                    </th>
                    <th scope="col">Last event</th>
                  </tr>
                </thead>
                <tbody>
                  {data?.facilities.map((x) => (
                    <tr key={x.id} className={cx("border-b border-line/60", selected === x.id && "bg-teal-soft/50")}>
                      <th scope="row" className="py-2 pr-3 text-left font-medium">
                        <button onClick={() => select(x.id)} className="text-left hover:text-teal hover:underline">
                          {x.name}
                        </button>
                        <span className="block text-xs font-normal text-muted">{TYPE_LABEL[x.facility_type]}</span>
                      </th>
                      <td className="pr-3">{x.district}</td>
                      <td className="pr-3">
                        <StatusPill status={x.status} />
                      </td>
                      <td className="pr-3 tabular-nums">{x.coverage_pct}%</td>
                      <td className="pr-3 tabular-nums">
                        {x.critical} / {x.high}
                      </td>
                      <td className="text-xs text-muted">{ago(x.last_event_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Operations panel */}
        <section
          aria-label="Network operations"
          className="flex min-h-[440px] flex-col rounded-[--radius-card] border border-line bg-white xl:h-[calc(100dvh-210px)]"
        >
          <div className="px-3 pt-2">
            <Tabs
              label="Operations"
              value={tab}
              onChange={setTab}
              tabs={[
                { id: "facility", label: "Facility" },
                { id: "events", label: "Events", count: feed.length },
                { id: "transfers", label: "Transfers", count: data?.transfers.length },
              ]}
            />
          </div>
          <div className="flex-1 overflow-y-auto p-4" role="tabpanel">
            {tab === "facility" &&
              (!selected ? (
                <Empty title="Select a facility">
                  Click a marker (or press Enter on a focused marker), or use the List view.
                </Empty>
              ) : detail.isPending ? (
                <Loading rows={6} />
              ) : detail.isError ? (
                <ErrorState error={detail.error} onRetry={() => detail.refetch()} />
              ) : (
                <div key={selected} className="anim-fade space-y-4">
                  <div>
                    <h2 className="text-lg font-semibold">{detail.data.name}</h2>
                    <p className="text-xs text-muted">
                      {TYPE_LABEL[detail.data.facility_type]} · {detail.data.district} ·{" "}
                      {detail.data.has_cold_chain ? "cold chain" : "no cold chain"}
                    </p>
                    <div className="mt-2 flex items-center gap-3">
                      <StatusPill status={detail.data.status} />
                      <span className="text-sm tabular-nums">{detail.data.coverage_pct}% coverage</span>
                      {detail.data.low_confidence > 0 && (
                        <Badge tone="warn">{detail.data.low_confidence} low-confidence</Badge>
                      )}
                    </div>
                  </div>
                  <div>
                    <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">
                      Most at-risk medicines
                    </h3>
                    <ul className="space-y-1.5">
                      {detail.data.positions.slice(0, 6).map((p) => (
                        <li
                          key={p.medicine_id}
                          className="flex items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2 text-sm"
                        >
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{p.medicine}</span>
                            <span className="text-xs text-muted">
                              {num(p.usable)} usable · {p.days_of_stock ?? "—"} days
                            </span>
                          </span>
                          <RiskBadge risk={p.risk} />
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">Last events</h3>
                    {detail.data.events.length === 0 ? (
                      <p className="text-sm text-muted">No events recorded yet.</p>
                    ) : (
                      <ul className="space-y-1 text-sm">
                        {detail.data.events.slice(0, 4).map((e) => (
                          <li key={e.id} className="flex justify-between gap-2">
                            <span className="truncate">{EVENT_LABEL[e.type] ?? e.type}</span>
                            <span className="shrink-0 text-xs text-muted">{ago(e.occurred_at)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Link
                      href={`/app/inventory?facility_id=${selected}`}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-teal px-3 text-sm font-medium text-white hover:bg-teal-dark"
                    >
                      <Boxes className="size-4" aria-hidden /> Inventory
                    </Link>
                    <Link
                      href={`/app/redistribution`}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-medium hover:border-teal"
                    >
                      <ArrowRightLeft className="size-4" aria-hidden /> Plan transfer
                    </Link>
                  </div>
                </div>
              ))}

            {tab === "events" &&
              (events.isPending ? (
                <Loading rows={8} />
              ) : feed.length === 0 ? (
                <Empty title="No events yet" />
              ) : (
                <ol className="space-y-1" aria-live="polite" aria-relevant="additions">
                  {feed.map((e) => (
                    <li key={e.id} className={cx("rounded-lg px-2.5 py-2", freshIds.has(e.id) && "flash")}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-[13px] font-semibold">
                          <Activity className="size-3.5 text-teal" aria-hidden />
                          {EVENT_LABEL[e.type] ?? e.type}
                        </span>
                        <span className="shrink-0 text-[11px] text-muted">{time(e.occurred_at)}</span>
                      </div>
                      <p className="truncate pl-5 text-xs text-muted">{eventText(e)}</p>
                      {e.source === "demo_simulator" && <p className="pl-5 text-[10px] text-teal">demo simulator</p>}
                    </li>
                  ))}
                </ol>
              ))}

            {tab === "transfers" &&
              (!data ? (
                <Loading rows={5} />
              ) : data.transfers.length === 0 ? (
                <Empty title="No active transfers">Generate a plan on the Redistribution page.</Empty>
              ) : (
                <ul className="space-y-2">
                  {data.transfers.map((t) => (
                    <li key={t.id} className="rounded-lg border border-line p-3 text-sm">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-semibold">
                          {t.source.name} → {t.destination.name}
                        </p>
                        <Badge tone={t.status === "proposed" ? "teal" : t.status === "approved" ? "ok" : "neutral"}>
                          {t.status.replace("_", " ")}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted">
                        {t.medicine.name} · {num(t.approved_quantity ?? t.proposed_quantity)} units
                      </p>
                      <Link
                        href={`/app/redistribution?proposal=${t.id}`}
                        className="mt-1 inline-block text-xs font-semibold text-teal hover:underline"
                      >
                        Open in Redistribution
                      </Link>
                    </li>
                  ))}
                </ul>
              ))}
          </div>
        </section>
      </div>
    </>
  );
}
