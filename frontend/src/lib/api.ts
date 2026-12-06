// Same-origin by default: next.config.ts proxies /api/v1 to the backend (BACKEND_URL).
export const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "/api/v1";
export const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:8000/api/v1/network/stream";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public detail?: unknown,
  ) {
    super(message);
  }
}

function messageFrom(detail: unknown, status: number): string {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) return detail.map((d) => d?.msg ?? String(d)).join("; ");
  if (detail && typeof detail === "object" && "message" in detail)
    return String((detail as { message: string }).message);
  return `Request failed (${status})`;
}

export async function api<T>(
  path: string,
  opts: { method?: string; body?: unknown; idempotencyKey?: string; signal?: AbortSignal } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: opts.method ?? "GET",
      credentials: "include",
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    });
  } catch {
    throw new ApiError(0, "Cannot reach the AUSHADHI NET API. Is the backend running?");
  }
  if (res.status === 401 && typeof window !== "undefined" && window.location.pathname.startsWith("/app")) {
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
  }
  if (!res.ok) {
    let detail: unknown;
    try {
      detail = (await res.json()).detail;
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(res.status, messageFrom(detail, res.status), detail);
  }
  return res.json() as Promise<T>;
}

export const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

export const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

// ---------- shared response types ----------
export type Risk = "critical" | "high" | "medium" | "low" | "unknown";
export type FacilityStatus = "healthy" | "moderate" | "at_risk";

export interface Me {
  id: string;
  email: string;
  display_name: string;
  role: string;
  facility: { id: string; name: string } | null;
  district_scope: string[];
  is_demo: boolean;
  permissions: string[];
}

export interface Confidence {
  score: number;
  components: { freshness: number; reconciliation: number; completeness: number };
  reasons: string[];
  freshness_hours: number | null;
  variance: number | null;
}

export interface Position {
  facility_id: string;
  facility: string;
  district: string;
  medicine_id: string;
  medicine: string;
  dosage_form: string;
  category: string;
  ven_class: string;
  storage: string;
  usable: number;
  on_hand: number;
  blocked: number;
  expiring_units: number;
  projected_waste_units: number;
  projected_waste_value: number;
  nearest_expiry: string | null;
  avg_daily: number | null;
  days_of_stock: number | null;
  safety_stock: number;
  lead_time_demand: number;
  shortfall: number;
  surplus: number;
  risk: Risk;
  confidence: Confidence;
  requires_verification: boolean;
}

export interface FacilitySummary {
  id: string;
  code: string;
  name: string;
  facility_type: string;
  district: string;
  lat: number;
  lng: number;
  is_active: boolean;
  bed_capacity: number | null;
  has_cold_chain: boolean;
  data_source: string;
  last_event_at: string | null;
  coverage_pct: number;
  status: FacilityStatus;
  critical: number;
  high: number;
  low_confidence: number;
}

export interface Constraints {
  purpose?: "shortage" | "expiry_rescue";
  rescue?: { projected_waste: number; recipient_capacity: number; at_risk_expiry: string | null } | null;
  donor_usable: number;
  donor_floor: number;
  donor_after_transfer: number;
  donor_safety_stock: number;
  donor_confidence: number | null;
  recipient_shortfall: number;
  recipient_usable: number;
  recipient_days_of_stock: number | null;
  recipient_confidence: number | null;
  eligible_donor_units: number;
  distance_km: number;
  transit_days: number;
  cold_chain_required: boolean;
  min_remaining_shelf_days: number;
  fefo_plan: { batch_id: string; batch_number: string; expires_on: string; quantity: number }[];
  violations: string[];
  binding: string[];
}

export interface Proposal {
  id: string;
  status: string;
  priority: "high" | "medium" | "low";
  medicine: { id: string; name: string; ven_class: string };
  source: { id: string; name: string; lat: number; lng: number };
  destination: { id: string; name: string; lat: number; lng: number };
  proposed_quantity: number;
  approved_quantity: number | null;
  received_quantity: number | null;
  requires_verification: boolean;
  constraints: Constraints;
  rationale: {
    origin?: string;
    purpose?: "shortage" | "expiry_rescue";
    summary?: string;
    solver?: string;
    note?: string;
    rejected_reason?: string;
  };
  created_at: string;
  approved_at: string | null;
  dispatched_at: string | null;
  received_at: string | null;
}

export interface NetEvent {
  id: string;
  type: string;
  occurred_at: string;
  entity_type: string;
  entity_id: string;
  facility_id: string | null;
  source: string;
  payload: Record<string, unknown>;
}

export interface MedicineOption {
  medicine_id: string;
  medicine: string;
}

export interface RescueOpportunity {
  medicine_id: string;
  medicine: string;
  facility_id: string;
  facility: string;
  projected_waste_units: number;
  projected_waste_value: number;
  nearest_expiry: string | null;
  value_recoverable: number;
  action: "transfer" | "prioritise_dispensing";
  options: {
    facility_id: string;
    facility: string;
    quantity: number;
    distance_km: number;
    recipient_days_of_stock: number | null;
    at_risk_expiry: string | null;
  }[];
}
