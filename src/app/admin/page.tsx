"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api, ApiError, formatBytes, formatDate } from "@/lib/api-client";
import { useSession } from "@/components/session/SessionProvider";
import { AuthGate } from "@/components/AuthGate";
import { AppShell } from "@/components/AppShell";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  PageLoader,
  StatusBadge,
} from "@/components/ui";

/* ── Payload types ─────────────────────────────────────────────────────── */

interface AdminStats {
  users: { total: number; newThisMonth: number };
  jobs: { total: number; completed: number; failed: number; inFlight: number };
  generationsThisMonth: number;
  projects: { count: number; storageBytes: number };
  providers: Array<{
    providerKey: string;
    displayName: string;
    engineType: string;
    isEnabled: boolean;
    isPrimary: boolean;
    lastHealthStatus: string | null;
  }>;
}

interface AdminUser {
  id: string;
  email: string;
  name: string | null;
  role: "USER" | "ADMIN";
  status: "ACTIVE" | "SUSPENDED";
  emailVerified: boolean;
  createdAt: string;
  projectCount: number;
}

interface AdminJob {
  id: string;
  status: string;
  currentStage: number;
  qualityLevel: string;
  retryCount: number;
  errorCode: string | null;
  userFacingError: string | null;
  createdAt: string;
  user: { email: string; name: string | null } | null;
  guestSessionId: string | null;
}

interface AdminSettings {
  guestDemoLimit: number;
  freeMonthlyGenerationLimit: number;
  freeMaxSavedProjects: number;
  maintenanceMode: boolean;
}

interface AdminProvider {
  id: string;
  engineType: string;
  providerKey: string;
  displayName: string;
  isEnabled: boolean;
  isPrimary: boolean;
  lastHealthStatus: string | null;
  hasStoredKey: boolean;
}

type Tab = "overview" | "users" | "jobs" | "settings" | "providers";

function AdminInner() {
  const { user } = useSession();
  const [tab, setTab] = useState<Tab>("overview");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [userSearch, setUserSearch] = useState("");
  const [jobs, setJobs] = useState<AdminJob[] | null>(null);
  const [jobStatus, setJobStatus] = useState("ALL");
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [providers, setProviders] = useState<AdminProvider[] | null>(null);
  const [providerKeyInput, setProviderKeyInput] = useState<Record<string, string>>({});

  const isAdmin = user?.role === "ADMIN";

  const load = useCallback(async () => {
    if (!isAdmin) return;
    // Yield before writing state so the mount effect never sets state synchronously.
    await Promise.resolve();
    setError(null);
    try {
      const [statsData, usersData, jobsData, settingsData, providersData] = await Promise.all([
        api.get<AdminStats>("/api/admin/stats"),
        api.get<{ users: AdminUser[] }>(`/api/admin/users?pageSize=50${userSearch ? `&search=${encodeURIComponent(userSearch)}` : ""}`),
        api.get<{ jobs: AdminJob[] }>(`/api/admin/jobs?pageSize=25&status=${jobStatus}`),
        api.get<{ settings: AdminSettings }>("/api/admin/settings"),
        api.get<{ providers: AdminProvider[] }>("/api/admin/providers"),
      ]);
      setStats(statsData);
      setUsers(usersData.users);
      setJobs(jobsData.jobs);
      setSettings(settingsData.settings);
      setProviders(providersData.providers);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load admin data.");
    }
  }, [isAdmin, userSearch, jobStatus]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async admin data fetch, no sync cascade
    void load();
  }, [load]);

  const updateUser = async (userId: string, updates: { role?: "USER" | "ADMIN"; status?: "ACTIVE" | "SUSPENDED" }) => {
    try {
      await api.patch("/api/admin/users", { userId, ...updates });
      setNotice("User updated.");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Update failed.");
    }
  };

  const saveSettings = async (updates: Partial<AdminSettings>) => {
    try {
      const result = await api.put<{ settings: AdminSettings }>("/api/admin/settings", updates);
      setSettings(result.settings);
      setNotice("Settings saved.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save settings.");
    }
  };

  const saveProvider = async (configId: string, updates: Record<string, unknown>) => {
    try {
      await api.put("/api/admin/providers", { configId, ...updates });
      setNotice("Provider updated.");
      setProviderKeyInput((current) => ({ ...current, [configId]: "" }));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not update provider.");
    }
  };

  useEffect(() => {
    if (notice) {
      const timer = window.setTimeout(() => setNotice(null), 3000);
      return () => window.clearTimeout(timer);
    }
  }, [notice]);

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <Alert tone="danger">
          Administrator access is required. Your account ({user?.email}) does not have the ADMIN role.
        </Alert>
        <p className="mt-4 text-center">
          <Link href="/dashboard" className="text-sm font-semibold text-[var(--kami-accent-text)] hover:underline kami-focus">
            Back to dashboard
          </Link>
        </p>
      </div>
    );
  }

  if (!stats || !users || !jobs || !settings || !providers) {
    return error ? (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <Alert tone="danger">{error}</Alert>
      </div>
    ) : (
      <PageLoader label="Loading admin console…" />
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-extrabold tracking-tight">Admin console</h1>
      <p className="mt-1 text-sm text-[var(--kami-muted)]">
        User management, job monitoring, system settings and AI provider configuration. All actions
        are audited server-side.
      </p>

      {(error || notice) && (
        <div className="mt-4 space-y-2">
          {error && (
            <Alert tone="danger">
              {error}
            </Alert>
          )}
          {notice && (
            <Alert tone="success">
              {notice}
            </Alert>
          )}
        </div>
      )}

      <div className="mt-5 flex flex-wrap gap-2" role="tablist" aria-label="Admin sections">
        {(
          [
            ["overview", "Overview"],
            ["users", "Users"],
            ["jobs", "Job monitoring"],
            ["settings", "System settings"],
            ["providers", "AI providers"],
          ] as Array<[Tab, string]>
        ).map(([value, label]) => (
          <button
            key={value}
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            className={`rounded-full px-4 py-1.5 text-xs font-bold transition-colors kami-focus ${
              tab === value
                ? "bg-[#252525] text-[#d0f701] dark:bg-[#d0f701] dark:text-[#252525]"
                : "border border-[var(--kami-border)] bg-[var(--kami-surface)] text-[var(--kami-muted)] hover:text-[var(--kami-ink)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <div className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[
            ["Total users", String(stats.users.total), `${stats.users.newThisMonth} new this month`],
            ["Generations (month)", String(stats.generationsThisMonth), `${stats.jobs.total} all-time`],
            ["Jobs in flight", String(stats.jobs.inFlight), `${stats.jobs.completed} completed · ${stats.jobs.failed} failed`],
            ["Storage used", formatBytes(stats.projects.storageBytes), `${stats.projects.count} projects`],
          ].map(([label, value, hint]) => (
            <Card key={label}>
              <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--kami-muted)]">{label}</h2>
              <p className="mt-2 text-2xl font-extrabold">{value}</p>
              <p className="mt-1 text-xs text-[var(--kami-muted)]">{hint}</p>
            </Card>
          ))}
          <Card className="col-span-2 lg:col-span-4">
            <h2 className="text-sm font-extrabold">Provider health</h2>
            <ul className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {stats.providers.map((provider) => (
                <li key={provider.providerKey} className="flex items-center justify-between rounded-lg border border-[var(--kami-border)] px-3 py-2 text-xs">
                  <span className="font-semibold">{provider.displayName}</span>
                  <Badge tone={provider.lastHealthStatus === "healthy" ? "success" : provider.lastHealthStatus === "unreachable" ? "danger" : "neutral"}>
                    {provider.isEnabled ? provider.lastHealthStatus ?? "unknown" : "disabled"}
                  </Badge>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      {tab === "users" && (
        <div className="mt-6">
          <form
            className="flex max-w-sm items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void load();
            }}
          >
            <Field label="Search users" htmlFor="admin-user-search">
              <Input
                id="admin-user-search"
                value={userSearch}
                onChange={(event) => setUserSearch(event.target.value)}
                placeholder="Email or name"
              />
            </Field>
            <Button type="submit" size="sm" variant="secondary">
              Search
            </Button>
          </form>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--kami-border)] text-xs uppercase tracking-wide text-[var(--kami-muted)]">
                  <th scope="col" className="py-2 pr-3">Email</th>
                  <th scope="col" className="py-2 pr-3">Name</th>
                  <th scope="col" className="py-2 pr-3">Role</th>
                  <th scope="col" className="py-2 pr-3">Status</th>
                  <th scope="col" className="py-2 pr-3">Projects</th>
                  <th scope="col" className="py-2 pr-3">Joined</th>
                  <th scope="col" className="py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((adminUser) => (
                  <tr key={adminUser.id} className="border-b border-[var(--kami-border)]">
                    <td className="py-2 pr-3 font-semibold">{adminUser.email}</td>
                    <td className="py-2 pr-3">{adminUser.name ?? "—"}</td>
                    <td className="py-2 pr-3">
                      <Badge tone={adminUser.role === "ADMIN" ? "info" : "neutral"}>{adminUser.role}</Badge>
                    </td>
                    <td className="py-2 pr-3">
                      <StatusBadge status={adminUser.status} />
                    </td>
                    <td className="py-2 pr-3">{adminUser.projectCount}</td>
                    <td className="py-2 pr-3 text-xs text-[var(--kami-muted)]">{formatDate(adminUser.createdAt)}</td>
                    <td className="py-2">
                      <div className="flex gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            updateUser(adminUser.id, {
                              role: adminUser.role === "ADMIN" ? "USER" : "ADMIN",
                            })
                          }
                        >
                          {adminUser.role === "ADMIN" ? "Demote" : "Make admin"}
                        </Button>
                        <Button
                          size="sm"
                          variant={adminUser.status === "ACTIVE" ? "secondary" : "primary"}
                          onClick={() =>
                            updateUser(adminUser.id, {
                              status: adminUser.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE",
                            })
                          }
                        >
                          {adminUser.status === "ACTIVE" ? "Suspend" : "Reinstate"}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "jobs" && (
        <div className="mt-6">
          <div className="flex flex-wrap gap-2">
            {["ALL", "IN_PROGRESS", "PENDING", "COMPLETED", "FAILED", "CANCELED"].map((value) => (
              <button
                key={value}
                aria-pressed={jobStatus === value}
                onClick={() => setJobStatus(value)}
                className={`rounded-full px-3 py-1.5 text-xs font-bold kami-focus ${
                  jobStatus === value
                    ? "bg-[#252525] text-[#d0f701] dark:bg-[#d0f701] dark:text-[#252525]"
                    : "border border-[var(--kami-border)] text-[var(--kami-muted)]"
                }`}
              >
                {value.replace(/_/g, " ")}
              </button>
            ))}
          </div>
          {jobs.length === 0 ? (
            <div className="mt-4">
              <EmptyState title="No jobs match this filter" />
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--kami-border)] text-xs uppercase tracking-wide text-[var(--kami-muted)]">
                    <th scope="col" className="py-2 pr-3">Job</th>
                    <th scope="col" className="py-2 pr-3">Owner</th>
                    <th scope="col" className="py-2 pr-3">Status</th>
                    <th scope="col" className="py-2 pr-3">Stage</th>
                    <th scope="col" className="py-2 pr-3">Error</th>
                    <th scope="col" className="py-2">Created</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((job) => (
                    <tr key={job.id} className="border-b border-[var(--kami-border)]">
                      <td className="py-2 pr-3 font-mono text-xs">{job.id.slice(0, 8)}…</td>
                      <td className="py-2 pr-3">{job.user?.email ?? `guest ${job.guestSessionId?.slice(0, 8)}…`}</td>
                      <td className="py-2 pr-3">
                        <StatusBadge status={job.status} />
                      </td>
                      <td className="py-2 pr-3">{job.currentStage}/9</td>
                      <td className="py-2 pr-3 max-w-[260px]">
                        <span className="block truncate text-xs text-[var(--kami-danger)]" title={job.userFacingError ?? job.errorCode ?? ""}>
                          {job.errorCode ?? "—"}
                          {job.userFacingError ? ` · ${job.userFacingError}` : ""}
                        </span>
                      </td>
                      <td className="py-2 text-xs text-[var(--kami-muted)]">{formatDate(job.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "settings" && (
        <Card className="mt-6 max-w-xl">
          <h2 className="text-sm font-extrabold">System settings</h2>
          <div className="mt-4 space-y-4">
            <Field label="Guest demo generations per session" htmlFor="setting-guest">
              <Input
                id="setting-guest"
                type="number"
                min={0}
                value={settings.guestDemoLimit}
                onChange={(event) =>
                  setSettings({ ...settings, guestDemoLimit: Number(event.target.value) })
                }
              />
            </Field>
            <Field label="Free monthly generations" htmlFor="setting-monthly">
              <Input
                id="setting-monthly"
                type="number"
                min={0}
                value={settings.freeMonthlyGenerationLimit}
                onChange={(event) =>
                  setSettings({ ...settings, freeMonthlyGenerationLimit: Number(event.target.value) })
                }
              />
            </Field>
            <Field label="Free max saved projects" htmlFor="setting-projects">
              <Input
                id="setting-projects"
                type="number"
                min={0}
                value={settings.freeMaxSavedProjects}
                onChange={(event) =>
                  setSettings({ ...settings, freeMaxSavedProjects: Number(event.target.value) })
                }
              />
            </Field>
            <label className="flex items-center justify-between text-sm">
              <span>Maintenance mode (blocks non-admin generations)</span>
              <input
                type="checkbox"
                className="h-4 w-4 accent-[var(--kami-accent-text)]"
                checked={settings.maintenanceMode}
                onChange={(event) => setSettings({ ...settings, maintenanceMode: event.target.checked })}
              />
            </label>
            <Button onClick={() => saveSettings(settings)}>Save settings</Button>
          </div>
        </Card>
      )}

      {tab === "providers" && (
        <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
          {providers.map((provider) => (
            <Card key={provider.id}>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-extrabold">{provider.displayName}</h2>
                  <p className="text-xs text-[var(--kami-muted)]">
                    {provider.engineType} · key: {provider.providerKey}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge tone={provider.isPrimary ? "info" : "neutral"}>
                    {provider.isPrimary ? "primary" : "backup"}
                  </Badge>
                  <Badge tone={provider.isEnabled ? "success" : "neutral"}>
                    {provider.isEnabled ? "enabled" : "disabled"}
                  </Badge>
                  <Badge tone={provider.hasStoredKey ? "success" : "warning"}>
                    {provider.hasStoredKey ? "key stored" : "no stored key"}
                  </Badge>
                </div>
              </div>
              <div className="mt-3 space-y-2">
                <Field label="Rotate API key (stored encrypted, never displayed)" htmlFor={`provider-key-${provider.id}`}>
                  <Input
                    id={`provider-key-${provider.id}`}
                    type="password"
                    value={providerKeyInput[provider.id] ?? ""}
                    onChange={(event) =>
                      setProviderKeyInput((current) => ({ ...current, [provider.id]: event.target.value }))
                    }
                    placeholder="Paste new API key"
                    autoComplete="off"
                  />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => saveProvider(provider.id, { apiKey: providerKeyInput[provider.id] })}
                    disabled={!providerKeyInput[provider.id]}
                  >
                    Store key
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => saveProvider(provider.id, { isEnabled: !provider.isEnabled })}
                  >
                    {provider.isEnabled ? "Disable" : "Enable"}
                  </Button>
                  {!provider.isPrimary && (
                    <Button size="sm" variant="secondary" onClick={() => saveProvider(provider.id, { isPrimary: true })}>
                      Make primary
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export default function AdminPage() {
  return (
    <AppShell>
      <AuthGate>
        <AdminInner />
      </AuthGate>
    </AppShell>
  );
}
