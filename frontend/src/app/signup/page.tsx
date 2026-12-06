"use client";

import { Building2, Eye, EyeOff, KeyRound, Lock, Mail, User } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { AuthShell } from "@/components/AuthShell";
import { Button, Field, inputCls, Notice } from "@/components/ui";
import { api, ApiError } from "@/lib/api";

const ROLES = [
  { value: "inventory_officer", label: "Inventory Officer / Pharmacist" },
  { value: "procurement_officer", label: "Procurement Officer" },
  { value: "viewer", label: "Viewer / Auditor" },
];

type Errors = Partial<Record<"name" | "email" | "password" | "confirm" | "terms", string>>;

export default function SignupPage() {
  const [f, setF] = useState({
    name: "",
    email: "",
    password: "",
    confirm: "",
    role: "viewer",
    invite: "",
    terms: false,
  });
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [done, setDone] = useState<{ status: string; role: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value });

  function validate(): Errors {
    const e: Errors = {};
    if (f.name.trim().length < 2) e.name = "Enter your full name";
    if (!/^\S+@\S+\.\S+$/.test(f.email)) e.email = "Enter a valid email address";
    if (f.password.length < 10 || !/\d/.test(f.password) || !/[a-z]/i.test(f.password))
      e.password = "At least 10 characters with letters and numbers";
    if (f.confirm !== f.password) e.confirm = "Passwords do not match";
    if (!f.terms) e.terms = "Please accept the terms to continue";
    return e;
  }

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    const e = validate();
    setErrors(e);
    setServerError(null);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const r = await api<{ status: string; role: string }>("/auth/signup", {
        method: "POST",
        body: {
          full_name: f.name,
          email: f.email,
          password: f.password,
          requested_role: f.role,
          invite_code: f.invite || null,
          accept_terms: f.terms,
        },
      });
      setDone(r);
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : "Sign-up failed");
    } finally {
      setBusy(false);
    }
  }

  const err = (k: keyof Errors) => ({
    "aria-invalid": !!errors[k],
    "aria-describedby": errors[k] ? `${k}-error` : undefined,
  });

  if (done)
    return (
      <AuthShell variant="signup">
        <h2 className="text-3xl font-bold tracking-tight">
          {done.status === "active" ? "Account created" : "Request received"}
        </h2>
        <div className="mt-5">
          {done.status === "active" ? (
            <Notice tone="ok">Your invitation was accepted. You can log in now.</Notice>
          ) : (
            <Notice tone="info">
              An administrator must activate your account before you can log in. Privileged roles are invitation-only.
            </Notice>
          )}
        </div>
        <Link
          href="/login"
          className="mt-6 inline-flex h-11 w-full items-center justify-center rounded-lg bg-navy font-semibold text-white hover:bg-navy-3"
        >
          Go to login
        </Link>
      </AuthShell>
    );

  return (
    <AuthShell variant="signup">
      <h2 className="text-3xl font-bold tracking-tight">Create an Account</h2>
      <p className="mt-1 text-muted">Request access to AUSHADHI NET</p>
      <form onSubmit={submit} className="mt-6 space-y-3.5" noValidate>
        <Field label="Full Name" htmlFor="name" error={errors.name}>
          <div className="relative">
            <User
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <input
              id="name"
              autoComplete="name"
              value={f.name}
              onChange={set("name")}
              placeholder="Enter your full name"
              className={`${inputCls} pl-9`}
              {...err("name")}
            />
          </div>
        </Field>
        <Field label="Email Address" htmlFor="email" error={errors.email}>
          <div className="relative">
            <Mail
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <input
              id="email"
              type="email"
              autoComplete="email"
              value={f.email}
              onChange={set("email")}
              placeholder="Enter your email address"
              className={`${inputCls} pl-9`}
              {...err("email")}
            />
          </div>
        </Field>
        <div className="grid gap-3.5 sm:grid-cols-2">
          <Field label="Password" htmlFor="password" error={errors.password}>
            <div className="relative">
              <Lock
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
                aria-hidden
              />
              <input
                id="password"
                type={show ? "text" : "password"}
                autoComplete="new-password"
                value={f.password}
                onChange={set("password")}
                placeholder="Create a password"
                className={`${inputCls} px-9`}
                {...err("password")}
              />
              <button
                type="button"
                onClick={() => setShow((s) => !s)}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-muted hover:text-ink"
                aria-label={show ? "Hide passwords" : "Show passwords"}
                aria-pressed={show}
              >
                {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </Field>
          <Field label="Confirm Password" htmlFor="confirm" error={errors.confirm}>
            <input
              id="confirm"
              type={show ? "text" : "password"}
              autoComplete="new-password"
              value={f.confirm}
              onChange={set("confirm")}
              placeholder="Confirm password"
              className={inputCls}
              {...err("confirm")}
            />
          </Field>
        </div>
        <Field
          label="Invitation code (optional)"
          htmlFor="invite"
          hint="Invited by an administrator? Your role comes from the invitation."
        >
          <div className="relative">
            <KeyRound
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <input
              id="invite"
              value={f.invite}
              onChange={set("invite")}
              placeholder="Paste invitation code"
              className={`${inputCls} pl-9`}
              autoComplete="off"
            />
          </div>
        </Field>
        {!f.invite && (
          <Field
            label="Requested role"
            htmlFor="role"
            hint="Administrator roles are invitation-only. Requests are activated by an admin."
          >
            <div className="relative">
              <Building2
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
                aria-hidden
              />
              <select id="role" value={f.role} onChange={set("role")} className={`${inputCls} pl-9`}>
                {ROLES.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
          </Field>
        )}
        <div>
          <label className="flex items-start gap-2.5 text-sm">
            <input
              type="checkbox"
              checked={f.terms}
              onChange={set("terms")}
              className="mt-0.5 size-4 accent-teal"
              {...err("terms")}
            />
            <span>I agree to use this prototype only with non-patient, synthetic or aggregate data.</span>
          </label>
          {errors.terms && (
            <p id="terms-error" className="mt-1 text-xs font-medium text-danger">
              {errors.terms}
            </p>
          )}
        </div>
        {serverError && (
          <div role="alert">
            <Notice tone="danger">{serverError}</Notice>
          </div>
        )}
        <Button type="submit" className="h-11 w-full bg-navy text-base hover:bg-navy-3" loading={busy}>
          Create Account
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        Already have an account?{" "}
        <Link href="/login" className="font-semibold text-teal hover:underline">
          Log In
        </Link>
      </p>
    </AuthShell>
  );
}
