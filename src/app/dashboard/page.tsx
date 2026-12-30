"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Boxes, Plus, Sparkles, Trash2, FolderOpen } from "lucide-react";
import { api, ApiError, formatBytes, formatDate } from "@/lib/api-client";
import { useSession } from "@/components/session/SessionProvider";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Modal,
  PageLoader,
  ProgressBar,
} from "@/components/ui";

interface ProjectSummary {
  id: string;
  title: string;
  subjectCategory: string;
  qualityLevel: string;
  subjectSummary: string;
  totalStorageBytes: number;
  createdAt: string;
  generationJobId: string;
  polygonCount: number;
  partsCount: number;
  totalSheets: number;
}

interface ProjectsResponse {
  projects: ProjectSummary[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
  quota: {
    monthlyLimit: number;
    monthlyUsed: number;
    monthlyRemaining: number;
    maxSavedProjects: number;
    savedProjectsCount: number;
    savedProjectsRemaining: number;
  };
}

interface NotificationItem {
  id: string;
  title: string;
  message: string;
  readAt: string | null;
  createdAt: string;
}

interface NotificationsResponse {
  items: NotificationItem[];
  totalCount: number;
  unreadCount: number;
}

export default function DashboardPage() {
  const { status, user, guestRemaining, storageUsedBytes, refresh } = useSession();
  const [data, setData] = useState<ProjectsResponse | null>(null);
  const [notifications, setNotifications] = useState<NotificationsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    // Yield before writing state so the mount effect never sets state synchronously.
    await Promise.resolve();
    setError(null);
    try {
      const projects = await api.get<ProjectsResponse>("/api/projects?pageSize=8");
      setData(projects);
      if (user) {
        setNotifications(
          await api
            .get<NotificationsResponse>("/api/notifications?pageSize=5")
            .catch(() => null)
        );
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load your dashboard.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (status === "user" || status === "guest")
      // eslint-disable-next-line react-hooks/set-state-in-effect -- async data fetch, no sync cascade
      void load();
  }, [status, load]);

  const markNotificationRead = async (notificationId: string) => {
    try {
      await api.patch(`/api/notifications/${notificationId}/read`, {});
      setNotifications((current) =>
        current
          ? {
              ...current,
              unreadCount: Math.max(0, current.unreadCount - 1),
              items: current.items.map((item) =>
                item.id === notificationId ? { ...item, readAt: new Date().toISOString() } : item
              ),
            }
          : current
      );
    } catch {
      // Non-critical: leave the item unread on failure.
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.del(`/api/projects/${deleteTarget.id}`);
      setDeleteTarget(null);
      await load();
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete the project.");
    } finally {
      setDeleting(false);
    }
  };

  if (status === "loading" || (loading && status === "user")) {
    return <PageLoader />;
  }

  if (status === "guest") {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <Card>
          <h1 className="text-xl font-extrabold">Guest demo session</h1>
          <p className="mt-2 text-sm text-[var(--kami-muted)]">
            You have <strong>{guestRemaining ?? 0}</strong> free demo generation
            {guestRemaining === 1 ? "" : "s"} remaining in this session. Guest generations are not
            saved as projects — create a free account to keep up to 5 models with full artifacts.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link href="/dashboard/new">
              <Button>
                <Sparkles size={16} aria-hidden="true" />
                New generation
              </Button>
            </Link>
            <Link href="/dashboard/history">
              <Button variant="secondary">Demo history</Button>
            </Link>
            <Link href="/register">
              <Button variant="secondary">Create free account</Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <Alert tone="danger">{error}</Alert>
      </div>
    );
  }

  const quota = data?.quota;
  const projects = data?.projects ?? [];

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">
            Welcome back{user?.name ? `, ${user.name}` : ""}
          </h1>
          <p className="mt-1 text-sm text-[var(--kami-muted)]">
            Your papercraft projects, usage and recent activity.
          </p>
        </div>
        <Link href="/dashboard/new">
          <Button size="lg">
            <Plus size={17} aria-hidden="true" />
            New generation
          </Button>
        </Link>
      </div>

      {/* Usage cards */}
      {quota && (
        <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          <Card>
            <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--kami-muted)]">
              Generations this month
            </h2>
            <p className="mt-2 text-2xl font-extrabold">
              {quota.monthlyUsed}
              <span className="text-sm font-semibold text-[var(--kami-muted)]">
                {" "}
                / {quota.monthlyLimit}
              </span>
            </p>
            <div className="mt-3">
              <ProgressBar value={quota.monthlyUsed} max={quota.monthlyLimit} label="Monthly quota" />
            </div>
          </Card>
          <Card>
            <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--kami-muted)]">
              Saved projects
            </h2>
            <p className="mt-2 text-2xl font-extrabold">
              {quota.savedProjectsCount}
              <span className="text-sm font-semibold text-[var(--kami-muted)]">
                {" "}
                / {quota.maxSavedProjects}
              </span>
            </p>
            <div className="mt-3">
              <ProgressBar
                value={quota.savedProjectsCount}
                max={quota.maxSavedProjects}
                label="Project storage slots"
              />
            </div>
          </Card>
          <Card>
            <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--kami-muted)]">
              Artifact storage
            </h2>
            <p className="mt-2 text-2xl font-extrabold">{formatBytes(storageUsedBytes)}</p>
            <p className="mt-1 text-xs text-[var(--kami-muted)]">
              Across {quota.savedProjectsCount} private project{quota.savedProjectsCount === 1 ? "" : "s"}.
            </p>
          </Card>
        </div>
      )}

      {/* Projects */}
      <section className="mt-10" aria-labelledby="projects-heading">
        <div className="flex items-center justify-between">
          <h2 id="projects-heading" className="text-lg font-extrabold">
            My projects
          </h2>
          {data && data.pagination.total > projects.length && (
            <Link href="/dashboard/history" className="text-sm font-semibold text-[var(--kami-accent-text)] hover:underline kami-focus">
              View all ({data.pagination.total})
            </Link>
          )}
        </div>

        {projects.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              title="No saved projects yet"
              description="Generate your first papercraft model — it will be saved here automatically with all artifacts."
              action={
                <Link href="/dashboard/new">
                  <Button>
                    <Sparkles size={15} aria-hidden="true" />
                    Create your first model
                  </Button>
                </Link>
              }
            />
          </div>
        ) : (
          <ul className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {projects.map((project) => (
              <li key={project.id} className="kami-card kami-card-interactive flex flex-col p-5">
                <div className="flex items-start justify-between gap-2">
                  <span
                    aria-hidden="true"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--kami-indigo)_14%,transparent)] text-[var(--kami-indigo-text)]"
                  >
                    <Boxes size={20} strokeWidth={1.75} />
                  </span>
                  <button
                    onClick={() => setDeleteTarget(project)}
                    aria-label={`Delete project ${project.title}`}
                    title="Delete project"
                    className="rounded-lg p-1.5 text-[var(--kami-muted)] transition-colors duration-150 hover:bg-[var(--kami-surface-2)] hover:text-[var(--kami-danger)] kami-focus"
                  >
                    <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
                <h3 className="mt-4 truncate text-base font-bold tracking-tight" title={project.title}>
                  {project.title}
                </h3>
                <p className="mt-1 line-clamp-2 flex-1 text-xs leading-relaxed text-[var(--kami-muted)]">
                  {project.subjectSummary || "Papercraft generation"}
                </p>
                <dl className="mt-4 grid grid-cols-3 gap-2 text-left text-[11px] text-[var(--kami-muted)]">
                  <div>
                    <dt className="font-bold text-[var(--kami-ink)]">{project.partsCount}</dt>
                    <dd>parts</dd>
                  </div>
                  <div>
                    <dt className="font-bold text-[var(--kami-ink)]">{project.polygonCount.toLocaleString()}</dt>
                    <dd>polys</dd>
                  </div>
                  <div>
                    <dt className="font-bold text-[var(--kami-ink)]">{project.totalSheets}</dt>
                    <dd>sheets</dd>
                  </div>
                </dl>
                <div className="mt-4 flex items-center justify-between border-t border-[var(--kami-border)] pt-3">
                  <span className="text-[11px] text-[var(--kami-muted)]">
                    {formatDate(project.createdAt)}
                  </span>
                  <Link
                    href={`/dashboard/generations/${project.generationJobId}`}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--kami-accent-text)] hover:underline kami-focus"
                  >
                    <FolderOpen size={14} strokeWidth={1.75} aria-hidden="true" />
                    Open workbench
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Recent activity */}
      <section id="activity" className="mt-10 scroll-mt-20" aria-labelledby="activity-heading">
        <h2 id="activity-heading" className="text-lg font-extrabold">
          Recent activity
        </h2>
        {notifications === null ? (
          <p className="mt-2 text-sm text-[var(--kami-muted)]">No notifications to show.</p>
        ) : notifications.items.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--kami-muted)]">
            Nothing yet — activity and generation results will appear here.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-[var(--kami-border)] border-y border-[var(--kami-border)]">
            {notifications.items.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-4 py-3.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">
                    {!item.readAt && (
                      <span aria-hidden="true" className="mr-2 inline-block h-2 w-2 rounded-full bg-[var(--kami-accent-surface)]" />
                    )}
                    {item.title}
                  </p>
                  <p className="truncate text-xs text-[var(--kami-muted)]">{item.message}</p>
                </div>
                <span className="ml-auto flex shrink-0 items-center gap-2">
                  <span className="text-[11px] text-[var(--kami-muted)]">{formatDate(item.createdAt)}</span>
                  {!item.readAt && (
                    <button
                      onClick={() => markNotificationRead(item.id)}
                      className="rounded-md px-2 py-1 text-[11px] font-bold text-[var(--kami-indigo-text)] transition-colors duration-150 hover:bg-[var(--kami-surface-2)] kami-focus"
                    >
                      Mark read
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Delete confirmation */}
      <Modal
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Delete this project?"
      >
        <p className="text-sm text-[var(--kami-muted)]">
          <strong className="text-[var(--kami-ink)]">{deleteTarget?.title}</strong> and all of its
          artifacts (3D model files, papercraft sheets, assembly guide) will be permanently deleted
          from your storage. This cannot be undone.
        </p>
        <div className="mt-5 flex justify-end gap-3">
          <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
            Cancel
          </Button>
          <Button variant="danger" loading={deleting} onClick={handleDelete}>
            Delete permanently
          </Button>
        </div>
      </Modal>
    </div>
  );
}
