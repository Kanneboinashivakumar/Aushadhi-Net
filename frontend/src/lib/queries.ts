import { useQuery } from "@tanstack/react-query";
import { api, type FacilitySummary } from "./api";

export interface Medicine {
  id: string;
  code: string;
  label: string;
  category: string;
  ven_class: string;
  storage: string;
  dosage_form: string;
}

/** Reference data shared by many screens: one cache entry, one definition. */
export const useFacilities = (enabled = true) =>
  useQuery({
    queryKey: ["facilities"],
    queryFn: () => api<FacilitySummary[]>("/facilities"),
    staleTime: 5 * 60_000,
    enabled,
  });

export const useMedicines = (enabled = true) =>
  useQuery({
    queryKey: ["medicines"],
    queryFn: () => api<Medicine[]>("/medicines"),
    staleTime: 60 * 60_000,
    enabled,
  });
