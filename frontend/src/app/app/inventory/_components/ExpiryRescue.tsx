"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Recycle } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useCan } from "@/components/AppShell";
import { Badge, Button, Card, Empty, ErrorState, Loading, Notice } from "@/components/ui";
import { api, newKey, type Proposal, type RescueOpportunity } from "@/lib/api";
import { date, inr, num } from "@/lib/format";

/**
 * Stock that FEFO consumption will not use before it expires, and facilities that can use it in time.
 * Proposing a rescue creates a normal transfer proposal: constraints are re-checked and a second
 * person approves it, exactly like a shortage transfer.
 */
export function ExpiryRescue() {
  const can = useCan();
  const qc = useQueryClient();
  const rescue = useQuery({
    queryKey: ["expiry-rescue"],
    queryFn: () => api<RescueOpportunity[]>("/redistribution/expiry-rescue"),
  });
  const [created, setCreated] = useState<Proposal | null>(null);
  const propose = useMutation({
    mutationFn: (v: { opp: RescueOpportunity; facilityId: string; quantity: number }) =>
      api<Proposal>("/redistribution/proposals", {
        method: "POST",
        idempotencyKey: newKey(),
        body: {
          medicine_id: v.opp.medicine_id,
          source_facility_id: v.opp.facility_id,
          destination_facility_id: v.facilityId,
          quantity: v.quantity,
          purpose: "expiry_rescue",
        },
      }),
    onSuccess: (p) => {
      setCreated(p);
      qc.invalidateQueries({ queryKey: ["expiry-rescue"] });
      qc.invalidateQueries({ queryKey: ["proposals"] });
    },
  });

  return (
    <Card
      title="Projected waste & rescue"
      subtitle="Units that will expire before use at the current consumption rate (FEFO), and where they would be used in time"
      icon={<Recycle />}
    >
      {rescue.isError ? (
        <ErrorState error={rescue.error} onRetry={() => rescue.refetch()} />
      ) : !rescue.data ? (
        <Loading rows={3} />
      ) : rescue.data.length === 0 ? (
        <Empty title="No projected waste">All usable stock is expected to be consumed before it expires.</Empty>
      ) : (
        <div className="space-y-4">
          {created && (
            <Notice tone="ok">
              Rescue proposal created for {num(created.proposed_quantity)} units to {created.destination.name}. It now
              needs approval by a second authorised person.{" "}
              <Link href="/app/redistribution" className="font-medium text-teal underline">
                Review in Smart Redistribution
              </Link>
            </Notice>
          )}
          {propose.isError && <Notice tone="danger">{propose.error.message}</Notice>}
          {rescue.data.map((opp) => (
            <article key={`${opp.facility_id}-${opp.medicine_id}`} className="rounded-lg border border-line p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-semibold">{opp.medicine}</h3>
                  <p className="text-sm text-muted">
                    {opp.facility} · nearest expiry {date(opp.nearest_expiry)}
                  </p>
                </div>
                <div className="text-right">
                  <Badge tone="warn">{num(opp.projected_waste_units)} units projected to expire unused</Badge>
                  <p className="mt-1 text-xs text-muted">≈ {inr(opp.projected_waste_value)} at unit cost</p>
                </div>
              </div>
              {opp.options.length === 0 ? (
                <p className="mt-3 text-sm text-muted">
                  No facility within transfer limits can use this stock in time. Recommended action: prioritise
                  dispensing this batch (FEFO) and review the next order quantity.
                </p>
              ) : (
                <table className="mt-3 w-full text-sm">
                  <caption className="sr-only">Facilities that can consume {opp.medicine} before it expires</caption>
                  <thead className="text-left text-xs text-muted">
                    <tr>
                      <th scope="col" className="py-1.5">
                        Can use it in time
                      </th>
                      <th scope="col" className="text-right">
                        Units
                      </th>
                      <th scope="col" className="text-right">
                        Distance
                      </th>
                      <th scope="col" className="text-right">
                        <span className="sr-only">Action</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {opp.options.map((o) => (
                      <tr key={o.facility_id} className="border-t border-line/70">
                        <td className="py-2">{o.facility}</td>
                        <td className="text-right tabular-nums">{num(o.quantity)}</td>
                        <td className="text-right tabular-nums">{o.distance_km} km</td>
                        <td className="py-2 pl-3 text-right">
                          {can("transfer:propose") ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              loading={propose.isPending && propose.variables?.facilityId === o.facility_id}
                              onClick={() => propose.mutate({ opp, facilityId: o.facility_id, quantity: o.quantity })}
                              aria-label={`Propose rescue transfer of ${o.quantity} units to ${o.facility}`}
                            >
                              Propose rescue <ArrowRight className="size-3.5" aria-hidden />
                            </Button>
                          ) : (
                            <span className="text-xs text-muted">View only</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </article>
          ))}
        </div>
      )}
    </Card>
  );
}
