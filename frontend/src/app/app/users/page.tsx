"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, KeyRound, ShieldCheck, UserPlus, Users } from "lucide-react";
import { useState } from "react";
import { useCan, useMe } from "@/components/AppShell";
import {
  Badge,
  Button,
  Card,
  Dialog,
  Empty,
  ErrorState,
  Field,
  inputCls,
  Loading,
  Notice,
  PageHeader,
} from "@/components/ui";
import { api } from "@/lib/api";
import { ago, ROLE_LABEL, time } from "@/lib/format";
import { useFacilities } from "@/lib/queries";

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  role: string;
  facility: { id: string; name: string } | null;
  district_scope: string[];
  is_demo: boolean;
  is_active: boolean;
  last_login_at: string | null;
}
interface Roles {
  roles: string[];
  permissions: string[];
  matrix: Record<string, string[]>;
}

export default function UsersPage() {
  const can = useCan();
  const me = useMe();
  const qc = useQueryClient();
  const manage = can("users:manage");
  const [q, setQ] = useState("");
  const [inviting, setInviting] = useState(false);
  const [activity, setActivity] = useState<UserRow | null>(null);
  const users = useQuery({
    queryKey: ["users", q],
    queryFn: () => api<UserRow[]>(`/users${q ? `?q=${encodeURIComponent(q)}` : ""}`),
    placeholderData: (p) => p,
  });
  const roles = useQuery({ queryKey: ["roles"], queryFn: () => api<Roles>("/roles"), staleTime: Infinity });
  const refresh = () => qc.invalidateQueries({ queryKey: ["users"] });

  const status = useMutation({
    mutationFn: (u: UserRow) => api(`/users/${u.id}/status`, { method: "PATCH", body: { is_active: !u.is_active } }),
    onSuccess: refresh,
  });
  const role = useMutation({
    mutationFn: ({ u, r }: { u: UserRow; r: string }) =>
      api(`/users/${u.id}/role`, { method: "PATCH", body: { role: r } }),
    onSuccess: refresh,
  });
  const err = status.error ?? role.error;

  return (
    <>
      <PageHeader
        crumb="Users & Roles"
        title="Users & roles"
        description="Who can see and do what. Privileged roles are granted by invitation only; new self-service accounts stay inactive until approved."
        actions={
          manage && (
            <Button onClick={() => setInviting(true)}>
              <UserPlus className="size-4" aria-hidden /> Invite user
            </Button>
          )
        }
      />
      {err && (
        <div className="mb-3">
          <Notice tone="danger">{err.message}</Notice>
        </div>
      )}
      <Card
        title="Directory"
        icon={<Users />}
        bodyClass="p-0"
        action={
          <input
            type="search"
            aria-label="Search users"
            placeholder="Search name or email"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className={inputCls + " h-9 w-56"}
          />
        }
      >
        {users.isError ? (
          <div className="p-4">
            <ErrorState error={users.error} onRetry={() => users.refetch()} />
          </div>
        ) : !users.data ? (
          <div className="p-4">
            <Loading rows={5} />
          </div>
        ) : users.data.length === 0 ? (
          <div className="p-4">
            <Empty title="No users match" />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <caption className="sr-only">Users</caption>
              <thead className="bg-canvas text-left text-xs text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2.5">
                    User
                  </th>
                  <th scope="col">Role</th>
                  <th scope="col">Scope</th>
                  <th scope="col">Status</th>
                  <th scope="col">Last login</th>
                  <th scope="col" className="pr-4 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {users.data.map((u) => {
                  const self = u.id === me.id;
                  return (
                    <tr key={u.id} className="border-t border-line/70">
                      <td className="px-4 py-2.5">
                        <span className="font-medium">{u.display_name}</span>
                        {self && <span className="text-xs text-muted"> (you)</span>}
                        <span className="block text-xs text-muted">
                          {u.email}
                          {u.is_demo ? " · demo" : ""}
                        </span>
                      </td>
                      <td>
                        {manage && !self ? (
                          <select
                            aria-label={`Role for ${u.display_name}`}
                            value={u.role}
                            disabled={role.isPending}
                            onChange={(e) => role.mutate({ u, r: e.target.value })}
                            className={inputCls + " h-8 w-48 text-[13px]"}
                          >
                            {(roles.data?.roles ?? [u.role]).map((r) => (
                              <option key={r} value={r}>
                                {ROLE_LABEL[r] ?? r}
                              </option>
                            ))}
                          </select>
                        ) : (
                          (ROLE_LABEL[u.role] ?? u.role)
                        )}
                      </td>
                      <td className="text-xs text-muted">
                        {u.facility?.name ?? (u.district_scope.length ? u.district_scope.join(", ") : "Network")}
                      </td>
                      <td>{u.is_active ? <Badge tone="ok">Active</Badge> : <Badge tone="warn">Inactive</Badge>}</td>
                      <td className="text-xs text-muted">{u.last_login_at ? ago(u.last_login_at) : "never"}</td>
                      <td className="space-x-1.5 pr-4 text-right whitespace-nowrap">
                        {can("reports:export") && (
                          <Button size="sm" variant="ghost" onClick={() => setActivity(u)}>
                            Activity
                          </Button>
                        )}
                        {manage && !self && (
                          <Button
                            size="sm"
                            variant={u.is_active ? "danger" : "secondary"}
                            loading={status.isPending && status.variables?.id === u.id}
                            onClick={() => status.mutate(u)}
                          >
                            {u.is_active ? "Deactivate" : "Activate"}
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        className="mt-4"
        title="Permission matrix"
        icon={<ShieldCheck />}
        subtitle="Enforced on the server for every request; the UI only hides what you cannot do"
        bodyClass="p-0"
      >
        {!roles.data ? (
          <div className="p-4">
            <Loading rows={4} />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <caption className="sr-only">Role permission matrix</caption>
              <thead className="bg-canvas text-xs text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2.5 text-left">
                    Permission
                  </th>
                  {roles.data.roles.map((r) => (
                    <th key={r} scope="col" className="px-2 text-center">
                      {ROLE_LABEL[r] ?? r}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {roles.data.permissions.map((p) => (
                  <tr key={p} className="border-t border-line/70">
                    <th scope="row" className="px-4 py-2 text-left font-mono text-xs font-normal">
                      {p}
                    </th>
                    {roles.data.roles.map((r) => (
                      <td key={r} className="text-center">
                        {roles.data.matrix[r].includes(p) ? (
                          <>
                            <Check className="mx-auto size-4 text-teal" aria-hidden />
                            <span className="sr-only">Allowed</span>
                          </>
                        ) : (
                          <>
                            <span className="text-muted" aria-hidden>
                              —
                            </span>
                            <span className="sr-only">Not allowed</span>
                          </>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {manage && <InviteDialog open={inviting} onClose={() => setInviting(false)} roles={roles.data?.roles ?? []} />}
      <ActivityDialog user={activity} onClose={() => setActivity(null)} />
    </>
  );
}

function InviteDialog({ open, onClose, roles }: { open: boolean; onClose: () => void; roles: string[] }) {
  const facs = useFacilities(open);
  const [f, setF] = useState({ email: "", role: "inventory_officer", facility_id: "", districts: [] as string[] });
  const m = useMutation({
    mutationFn: () =>
      api<{ code: string; email: string; role: string }>("/users/invitations", {
        method: "POST",
        body: { email: f.email, role: f.role, facility_id: f.facility_id || null, district_scope: f.districts },
      }),
  });
  const needsFacility = f.role === "facility_manager" || f.role === "inventory_officer";
  const districts = [...new Set((facs.data ?? []).map((x) => x.district))].sort();
  const close = () => {
    m.reset();
    setF({ email: "", role: "inventory_officer", facility_id: "", districts: [] });
    onClose();
  };
  return (
    <Dialog open={open} onClose={close} title="Invite a user" variant="modal">
      {m.data ? (
        <div className="space-y-3 text-sm">
          <Notice tone="ok">
            Invitation created for {m.data.email} as {ROLE_LABEL[m.data.role] ?? m.data.role}.
          </Notice>
          <p>
            Email delivery is <strong>not configured</strong> in this deployment. Share this one-time code securely; it
            will not be shown again:
          </p>
          <p className="flex items-center gap-2 rounded-lg bg-canvas p-3 font-mono text-base">
            <KeyRound className="size-4 text-teal" aria-hidden />
            <span className="break-all select-all">{m.data.code}</span>
          </p>
          <div className="flex justify-end">
            <Button onClick={close}>Done</Button>
          </div>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            m.mutate();
          }}
        >
          <Field label="Email" htmlFor="inv-email">
            <input
              id="inv-email"
              type="email"
              required
              value={f.email}
              onChange={(e) => setF({ ...f, email: e.target.value })}
              className={inputCls}
            />
          </Field>
          <Field label="Role" htmlFor="inv-role">
            <select
              id="inv-role"
              value={f.role}
              onChange={(e) => setF({ ...f, role: e.target.value })}
              className={inputCls}
            >
              {roles.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r] ?? r}
                </option>
              ))}
            </select>
          </Field>
          {needsFacility && (
            <Field label="Facility" htmlFor="inv-fac">
              <select
                id="inv-fac"
                required
                value={f.facility_id}
                onChange={(e) => setF({ ...f, facility_id: e.target.value })}
                className={inputCls}
              >
                <option value="">Select facility</option>
                {(facs.data ?? []).map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {f.role === "district_admin" && (
            <fieldset>
              <legend className="mb-1 text-[13px] font-semibold">Districts</legend>
              <div className="grid grid-cols-2 gap-1 text-sm">
                {districts.map((d) => (
                  <label key={d} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="accent-teal"
                      checked={f.districts.includes(d)}
                      onChange={(e) =>
                        setF({
                          ...f,
                          districts: e.target.checked ? [...f.districts, d] : f.districts.filter((x) => x !== d),
                        })
                      }
                    />
                    {d}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {m.isError && <Notice tone="danger">{m.error.message}</Notice>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              type="submit"
              loading={m.isPending}
              disabled={f.role === "district_admin" && f.districts.length === 0}
            >
              Create invitation
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function ActivityDialog({ user, onClose }: { user: UserRow | null; onClose: () => void }) {
  const q = useQuery({
    queryKey: ["audit-user", user?.id],
    queryFn: () =>
      api<{ items: { id: string; action: string; entity_type: string; occurred_at: string; reason: string | null }[] }>(
        `/audit-events?actor_id=${user?.id}&limit=50`,
      ),
    enabled: !!user,
  });
  return (
    <Dialog open={!!user} onClose={onClose} title={user ? `Activity · ${user.display_name}` : ""}>
      {q.isError ? (
        <ErrorState error={q.error} />
      ) : !q.data ? (
        <Loading rows={5} />
      ) : q.data.items.length === 0 ? (
        <Empty title="No recorded activity" />
      ) : (
        <ol className="space-y-2 text-sm">
          {q.data.items.map((a) => (
            <li key={a.id} className="rounded-lg border border-line px-3 py-2">
              <span className="font-mono text-xs">{a.action}</span>
              <span className="block text-xs text-muted">
                {time(a.occurred_at)} · {a.entity_type}
                {a.reason ? ` · “${a.reason}”` : ""}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Dialog>
  );
}
