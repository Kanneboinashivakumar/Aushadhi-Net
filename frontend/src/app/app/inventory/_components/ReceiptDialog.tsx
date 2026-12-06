"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button, Dialog, Field, inputCls, Notice } from "@/components/ui";
import { api, newKey, type FacilitySummary } from "@/lib/api";
import { useMedicines } from "@/lib/queries";

export function ReceiptDialog({
  open,
  onClose,
  facilities,
}: {
  open: boolean;
  onClose: () => void;
  facilities: FacilitySummary[];
}) {
  const qc = useQueryClient();
  const meds = useMedicines(open);
  const [form, setForm] = useState({
    facility_id: "",
    medicine_id: "",
    batch_number: "",
    quantity: "",
    expires_on: "",
  });
  const [key, setKey] = useState(newKey);
  const m = useMutation({
    mutationFn: () =>
      api("/inventory/receipts", {
        method: "POST",
        body: { ...form, quantity: Number(form.quantity) },
        idempotencyKey: key,
      }),
    onSuccess: () => {
      qc.invalidateQueries();
      setForm({ facility_id: "", medicine_id: "", batch_number: "", quantity: "", expires_on: "" });
      setKey(newKey());
      onClose();
    },
  });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm({ ...form, [k]: e.target.value });
  return (
    <Dialog open={open} onClose={onClose} title="Receive stock (goods receipt)" variant="modal">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <Field label="Facility" htmlFor="r-fac">
          <select id="r-fac" required value={form.facility_id} onChange={set("facility_id")} className={inputCls}>
            <option value="">Select facility</option>
            {facilities.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Medicine" htmlFor="r-med">
          <select id="r-med" required value={form.medicine_id} onChange={set("medicine_id")} className={inputCls}>
            <option value="">Select medicine</option>
            {meds.data?.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Batch number" htmlFor="r-batch">
            <input
              id="r-batch"
              required
              pattern="[A-Za-z0-9\-_/]+"
              value={form.batch_number}
              onChange={set("batch_number")}
              className={inputCls}
            />
          </Field>
          <Field label="Quantity" htmlFor="r-qty">
            <input
              id="r-qty"
              type="number"
              min={1}
              required
              value={form.quantity}
              onChange={set("quantity")}
              className={inputCls}
            />
          </Field>
        </div>
        <Field label="Expiry date" htmlFor="r-exp">
          <input
            id="r-exp"
            type="date"
            required
            min={new Date(Date.now() + 86400000).toISOString().slice(0, 10)}
            value={form.expires_on}
            onChange={set("expires_on")}
            className={inputCls}
          />
        </Field>
        {m.isError && <Notice tone="danger">{m.error.message}</Notice>}
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={m.isPending}>
            Record receipt
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
