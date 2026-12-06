"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Plus, Snowflake } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { useCan } from "@/components/AppShell";
import { LeafletMap, type MapPoint } from "@/components/map";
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
  RiskBadge,
  StatusPill,
  statusColor,
} from "@/components/ui";
import { api, type FacilitySummary, type NetEvent, type Position } from "@/lib/api";
import { ago, eventText, num } from "@/lib/format";
import { TYPE_LABEL, TYPE_LETTER } from "@/lib/facility";
import { useFacilities } from "@/lib/queries";

type Detail = FacilitySummary & { positions: (Position & { medicine: string })[]; events: NetEvent[] };

export default function FacilitiesPage() {
  return (
    <Suspense fallback={<Loading rows={6} />}>
      <Facilities />
    </Suspense>
  );
}

function Facilities() {
  const can = useCan();
  const qc = useQueryClient();
  const router = useRouter();
  const id = useSearchParams().get("id");
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const list = useFacilities();
  const detail = useQuery({
    queryKey: ["facility", id],
    queryFn: () => api<Detail>(`/facilities/${id}`),
    enabled: !!id,
  });
  const select = (fid: string) => router.replace(`/app/facilities?id=${fid}`, { scroll: false });

  const rows = useMemo(
    () => (list.data ?? []).filter((f) => !q || (f.name + f.code + f.district).toLowerCase().includes(q.toLowerCase())),
    [list.data, q],
  );
  const points: MapPoint[] = useMemo(
    () =>
      rows.map((f) => ({
        id: f.id,
        lat: f.lat,
        lng: f.lng,
        color: statusColor[f.status],
        label: TYPE_LETTER[f.facility_type] ?? "F",
        title: `${f.name} — ${f.status.replace("_", " ")}`,
      })),
    [rows],
  );

  const patch = useMutation({
    mutationFn: (body: Partial<Pick<FacilitySummary, "is_active" | "has_cold_chain">>) =>
      api(`/facilities/${id}`, { method: "PATCH", body }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["facilities"] });
      qc.invalidateQueries({ queryKey: ["facility", id] });
    },
  });

  return (
    <>
      <PageHeader
        crumb="Facilities"
        title="Facility directory"
        description="Every hospital, CHC and PHC in the network with live stock health."
        actions={
          <>
            <DemoTag />
            {can("facilities:manage") && (
              <Button onClick={() => setCreating(true)}>
                <Plus className="size-4" aria-hidden /> Add facility
              </Button>
            )}
          </>
        }
      />
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
          <div className="min-w-0 space-y-4">
            <Card bodyClass="p-0">
              <div className="border-b border-line p-3">
                <label className="sr-only" htmlFor="f-q">
                  Search facilities
                </label>
                <input
                  id="f-q"
                  type="search"
                  placeholder="Search name, code or district"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  className={inputCls}
                />
              </div>
              {!list.data ? (
                <div className="p-4">
                  <Loading rows={6} />
                </div>
              ) : rows.length === 0 ? (
                <div className="p-4">
                  <Empty title="No facilities match" />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <caption className="sr-only">Facilities</caption>
                    <thead className="bg-canvas text-left text-xs text-muted">
                      <tr>
                        <th scope="col" className="px-4 py-2.5">
                          Facility
                        </th>
                        <th scope="col">District</th>
                        <th scope="col">Status</th>
                        <th scope="col" className="text-right">
                          Coverage
                        </th>
                        <th scope="col" className="text-right">
                          Critical / high
                        </th>
                        <th scope="col" className="pr-4 text-right">
                          Last event
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((f) => (
                        <tr
                          key={f.id}
                          onClick={() => select(f.id)}
                          className={cx(
                            "cursor-pointer border-t border-line/70 hover:bg-canvas",
                            f.id === id && "bg-teal-soft/50",
                            !f.is_active && "opacity-55",
                          )}
                        >
                          <td className="px-4 py-2.5">
                            <button
                              className="text-left font-medium hover:text-teal"
                              onClick={(e) => {
                                e.stopPropagation();
                                select(f.id);
                              }}
                            >
                              {f.name}
                            </button>
                            <span className="block text-xs text-muted">
                              {f.code} · {TYPE_LABEL[f.facility_type]}
                              {f.has_cold_chain ? " · cold chain" : ""}
                              {f.is_active ? "" : " · inactive"}
                            </span>
                          </td>
                          <td>{f.district}</td>
                          <td>
                            <StatusPill status={f.status} />
                          </td>
                          <td className="text-right tabular-nums">{f.coverage_pct}%</td>
                          <td className="text-right tabular-nums">
                            {f.critical} / {f.high}
                          </td>
                          <td className="pr-4 text-right text-xs text-muted">{ago(f.last_event_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
            <Card title="Map" subtitle="Positions are approximate (synthetic demo network)" bodyClass="p-0">
              <div className="h-80 overflow-hidden rounded-b-[--radius-card]">
                <LeafletMap points={points} selectedId={id} onSelect={select} />
              </div>
            </Card>
          </div>

          <aside className="min-w-0">
            <Card title="Facility profile" icon={<Building2 />} className="xl:sticky xl:top-20">
              {!id ? (
                <Empty title="Select a facility">
                  Pick a row or a map marker to see its stock positions and recent activity.
                </Empty>
              ) : detail.isError ? (
                <ErrorState error={detail.error} onRetry={() => detail.refetch()} />
              ) : !detail.data ? (
                <Loading rows={6} />
              ) : (
                <div key={detail.data.id} className="anim-fade space-y-4 text-sm">
                  <div>
                    <p className="text-lg font-semibold">{detail.data.name}</p>
                    <p className="text-muted">
                      {detail.data.code} · {TYPE_LABEL[detail.data.facility_type]} · {detail.data.district}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <StatusPill status={detail.data.status} />
                      {detail.data.has_cold_chain && (
                        <Badge tone="teal">
                          <Snowflake className="size-3" aria-hidden /> Cold chain
                        </Badge>
                      )}
                      {!detail.data.is_active && <Badge tone="danger">Inactive</Badge>}
                      {detail.data.low_confidence > 0 && (
                        <Badge tone="warn">{detail.data.low_confidence} need verification</Badge>
                      )}
                    </div>
                  </div>
                  <dl className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg bg-canvas p-2">
                      <dt className="text-xs text-muted">Coverage</dt>
                      <dd className="font-semibold">{detail.data.coverage_pct}%</dd>
                    </div>
                    <div className="rounded-lg bg-canvas p-2">
                      <dt className="text-xs text-muted">Beds</dt>
                      <dd className="font-semibold">{detail.data.bed_capacity ?? "—"}</dd>
                    </div>
                    <div className="rounded-lg bg-canvas p-2">
                      <dt className="text-xs text-muted">At risk</dt>
                      <dd className="font-semibold">{detail.data.critical + detail.data.high}</dd>
                    </div>
                  </dl>
                  <div>
                    <p className="mb-1.5 font-semibold">Most at-risk medicines</p>
                    <ul className="divide-y divide-line/70">
                      {detail.data.positions.slice(0, 8).map((p) => (
                        <li key={p.medicine_id} className="flex items-center justify-between gap-2 py-1.5">
                          <span className="min-w-0 truncate">{p.medicine}</span>
                          <span className="flex shrink-0 items-center gap-2 text-xs text-muted tabular-nums">
                            {num(p.usable)} u · {p.days_of_stock == null ? "—" : `${num(p.days_of_stock, 1)} d`}
                            <RiskBadge risk={p.risk} />
                          </span>
                        </li>
                      ))}
                    </ul>
                    <Link
                      href={`/app/inventory?facility_id=${detail.data.id}`}
                      className="mt-2 inline-block text-teal hover:underline"
                    >
                      Open full inventory →
                    </Link>
                  </div>
                  <div>
                    <p className="mb-1.5 font-semibold">Recent events</p>
                    {detail.data.events.length === 0 ? (
                      <p className="text-muted">No events yet.</p>
                    ) : (
                      <ul className="space-y-1.5">
                        {detail.data.events.map((e) => (
                          <li key={e.id} className="text-xs">
                            <span className="text-muted">{ago(e.occurred_at)}</span> · {eventText(e)}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  {can("facilities:manage") && (
                    <div className="flex flex-wrap gap-2 border-t border-line pt-3">
                      {patch.isError && <Notice tone="danger">{patch.error.message}</Notice>}
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={patch.isPending}
                        onClick={() => patch.mutate({ has_cold_chain: !detail.data.has_cold_chain })}
                      >
                        {detail.data.has_cold_chain ? "Mark cold chain unavailable" : "Mark cold chain available"}
                      </Button>
                      <Button
                        size="sm"
                        variant={detail.data.is_active ? "danger" : "secondary"}
                        loading={patch.isPending}
                        onClick={() => patch.mutate({ is_active: !detail.data.is_active })}
                      >
                        {detail.data.is_active ? "Deactivate" : "Reactivate"}
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </Card>
          </aside>
        </div>
      )}
      <CreateFacility
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(fid) => {
          setCreating(false);
          qc.invalidateQueries({ queryKey: ["facilities"] });
          select(fid);
        }}
      />
    </>
  );
}

function CreateFacility({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const blank = {
    code: "",
    name: "",
    facility_type: "phc",
    district: "",
    latitude: 17.4,
    longitude: 78.5,
    bed_capacity: "",
    has_cold_chain: true,
  };
  const [f, setF] = useState(blank);
  const m = useMutation({
    mutationFn: () =>
      api<{ id: string }>("/facilities", {
        method: "POST",
        body: { ...f, bed_capacity: f.bed_capacity === "" ? null : Number(f.bed_capacity) },
      }),
    onSuccess: (r) => {
      setF(blank);
      onCreated(r.id);
    },
  });
  return (
    <Dialog open={open} onClose={onClose} title="Add facility" variant="modal">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="Code" htmlFor="nf-code" hint="A–Z, 0–9, hyphen">
            <input
              id="nf-code"
              required
              pattern="[A-Z0-9-]{2,32}"
              value={f.code}
              onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })}
              className={inputCls}
            />
          </Field>
          <Field label="Type" htmlFor="nf-type">
            <select
              id="nf-type"
              value={f.facility_type}
              onChange={(e) => setF({ ...f, facility_type: e.target.value })}
              className={inputCls}
            >
              {Object.entries(TYPE_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Name" htmlFor="nf-name">
          <input
            id="nf-name"
            required
            minLength={2}
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            className={inputCls}
          />
        </Field>
        <Field label="District" htmlFor="nf-d">
          <input
            id="nf-d"
            required
            minLength={2}
            value={f.district}
            onChange={(e) => setF({ ...f, district: e.target.value })}
            className={inputCls}
          />
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Latitude" htmlFor="nf-lat">
            <input
              id="nf-lat"
              type="number"
              step="0.0001"
              min={15.5}
              max={20}
              required
              value={f.latitude}
              onChange={(e) => setF({ ...f, latitude: Number(e.target.value) })}
              className={inputCls}
            />
          </Field>
          <Field label="Longitude" htmlFor="nf-lng">
            <input
              id="nf-lng"
              type="number"
              step="0.0001"
              min={77}
              max={81.5}
              required
              value={f.longitude}
              onChange={(e) => setF({ ...f, longitude: Number(e.target.value) })}
              className={inputCls}
            />
          </Field>
          <Field label="Beds" htmlFor="nf-beds">
            <input
              id="nf-beds"
              type="number"
              min={0}
              max={5000}
              value={f.bed_capacity}
              onChange={(e) => setF({ ...f, bed_capacity: e.target.value })}
              className={inputCls}
            />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="accent-teal"
            checked={f.has_cold_chain}
            onChange={(e) => setF({ ...f, has_cold_chain: e.target.checked })}
          />{" "}
          Has cold-chain storage
        </label>
        {m.isError && <Notice tone="danger">{m.error.message}</Notice>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={m.isPending}>
            Create facility
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
