"use client";

import { ArrowRight, Eye, EyeOff, Lock, Mail } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { AuthShell } from "@/components/AuthShell";
import { Button, Field, inputCls, Notice } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { ROLE_LABEL } from "@/lib/format";

interface DemoAccount {
  role: string;
  display_name: string;
  email: string;
  facility: string | null;
}

function safeNext(n: string | null) {
  return n && n.startsWith("/app/") ? n : "/app/dashboard";
}

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [forgot, setForgot] = useState(false);
  const [demo, setDemo] = useState<DemoAccount[] | null>(null);

  useEffect(() => {
    api<DemoAccount[]>("/auth/demo-accounts")
      .then(setDemo)
      .catch(() => setDemo([]));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Enter a valid email address");
    if (!password) return setError("Enter your password");
    setBusy("login");
    try {
      await api("/auth/login", { method: "POST", body: { email, password } });
      router.push(next);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Login failed");
      setBusy(null);
    }
  }

  async function demoLogin(role: string) {
    setBusy(role);
    setError(null);
    try {
      await api("/auth/demo", { method: "POST", body: { role } });
      router.push(next);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Demo login failed");
      setBusy(null);
    }
  }

  return (
    <AuthShell variant="login">
      <h2 className="text-3xl font-bold tracking-tight">Welcome Back</h2>
      <p className="mt-1 text-muted">Log in to your AUSHADHI NET account</p>

      <form onSubmit={submit} className="mt-7 space-y-4" noValidate>
        <Field label="Email Address" htmlFor="email">
          <div className="relative">
            <Mail
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Enter your email"
              className={`${inputCls} h-11 pl-9`}
              required
            />
          </div>
        </Field>
        <Field label="Password" htmlFor="password">
          <div className="relative">
            <Lock
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <input
              id="password"
              type={show ? "text" : "password"}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              className={`${inputCls} h-11 px-9`}
              required
            />
            <button
              type="button"
              onClick={() => setShow((s) => !s)}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-muted hover:text-ink"
              aria-label={show ? "Hide password" : "Show password"}
              aria-pressed={show}
            >
              {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </Field>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setForgot((f) => !f)}
            className="text-sm font-semibold text-teal hover:underline"
            aria-expanded={forgot}
          >
            Forgot password?
          </button>
        </div>
        {forgot && (
          <Notice tone="info">
            Self-service reset needs email delivery, which is <strong>not configured</strong> in this deployment. Ask a
            Network Administrator to issue you a new invitation from <em>Users &amp; Roles</em>.
          </Notice>
        )}
        {error && (
          <div role="alert">
            <Notice tone="danger">{error}</Notice>
          </div>
        )}
        <Button type="submit" className="h-11 w-full bg-navy text-base hover:bg-navy-3" loading={busy === "login"}>
          Log In
        </Button>
      </form>

      <div className="my-6 flex items-center gap-3 text-sm text-muted">
        <span className="h-px flex-1 bg-line" /> Demo access <span className="h-px flex-1 bg-line" />
      </div>
      {demo === null ? (
        <div className="skeleton h-24" />
      ) : demo.length === 0 ? (
        <Notice tone="warn">Demo mode is disabled or the API is unreachable.</Notice>
      ) : (
        <div className="space-y-2" role="group" aria-label="Enter demo as a role">
          {demo.map((d, i) => (
            <button
              key={d.role}
              onClick={() => demoLogin(d.role)}
              disabled={!!busy}
              className="anim-rise group flex w-full items-center justify-between rounded-lg border border-line bg-white px-3.5 py-2.5 text-left transition-[border-color,background-color] duration-200 hover:border-teal hover:bg-teal-soft/40 disabled:opacity-60"
              style={{ "--d": `${i * 50}ms` } as React.CSSProperties}
            >
              <span>
                <span className="block text-sm font-semibold">{ROLE_LABEL[d.role] ?? d.role}</span>
                <span className="block text-xs text-muted">
                  {d.display_name}
                  {d.facility ? ` · ${d.facility}` : ""}
                </span>
              </span>
              <ArrowRight
                className="size-4 text-teal transition-transform duration-200 group-hover:translate-x-1"
                aria-hidden
              />
            </button>
          ))}
          <p className="pt-1 text-xs text-muted">
            Synthetic demo accounts. Password for all: shown in the project README.
          </p>
        </div>
      )}
      <p className="mt-8 text-center text-sm text-muted">
        Don&apos;t have an account?{" "}
        <Link href="/signup" className="font-semibold text-teal hover:underline">
          Sign Up
        </Link>
      </p>
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
