"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Boxes,
  Download,
  FolderOpen,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api, ApiError, formatBytes, formatDate } from "@/lib/api-client";
import { useSession } from "@/components/session/SessionProvider";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  PageLoader,
  ProgressBar,
  StatusBadge,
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
}

interface JobStage {
  stageNumber: number;
  stageLabel: string;
  status: string;
}

interface JobView {
  id: string;
  status: string;
  currentStage: number;
  qualityLevel: string;
  retryCount: number;
  isRetryEligible: boolean;
  errorCode: string | null;
  userFacingError: string | null;
  createdAt: string;
  completedAt: string | null;
  stages: JobStage[];
}

interface HistoryResponse {
  jobs: JobView[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

interface ArtifactsResponse {
  model3d: { glb?: { url: string; fileName: string } };
  papercraft: { pdf?: { url: string; fileName: string } };
}

const STATUS_FILTERS = ["ALL", "PENDING", "IN_PROGRESS", "COMPLETED", "FAILED", "CANCELED"] as const;
const QUALITY_FILTERS = ["ALL", "SIMPLE", "STANDARD", "DETAILED"] as const;

export default function GenerationHistoryPage() {
  const { status: authStatus, refresh } = useSession();
  const [tab, setTab] = useState<"projects" | "history">("projects");
  const [projectsData, setProjectsData] = useState<ProjectsResponse | null>(null);
  const [jobsData, setJobsData] = useState<HistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [qualityFilter, setQualityFilter] = useState<(typeof QUALITY_FILTERS)[number]>("ALL");
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_FILTERS)[number]>("ALL");
  const [sort, setSort] = useState<"newest" | "oldest">("newest");
  const [page, setPage] = useState(1);

  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    await Promise.resolve();
    setLoading(true);
    setError(null);
    try {
      const [jobs, projects] = await Promise.all([
        api.get<HistoryResponse>(
          `/api/generations?page=${page}&pageSize=10&status=${statusFilter}&sort=${sort}`
        ),
        authStatus === "user"
          ? api.get<ProjectsResponse>("/api/projects?pageSize=24").catch(() => null)
          : Promise.resolve(null),
      ]);
      setJobsData(jobs);
      setProjectsData(projects);
      if (authStatus === "guest") setTab("history");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load projects and history.");
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, sort, authStatus]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async data fetch
    void load();
  }, [load]);

  const filteredProjects = useMemo(() => {
    const list = projectsData?.projects ?? [];
    const q = search.trim().toLowerCase();
    return list.filter((project) => {
      if (qualityFilter !== "ALL" && project.qualityLevel !== qualityFilter) return false;
      if (!q) return true;
      return (
        project.title.toLowerCase().includes(q) ||
        project.subjectCategory.toLowerCase().includes(q) ||
        project.subjectSummary.toLowerCase().includes(q)
      );
    });
  }, [projectsData, search, qualityFilter]);

  const handleRetry = async (jobId: string) => {
    setRetryingId(jobId);
    try {
      await api.post(`/api/generations/${jobId}/retry`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not retry this job.");
    } finally {
      setRetryingId(null);
    }
  };

  const handleQuickDownload = async (project: ProjectSummary) => {
    setDownloadingId(project.id);
    setError(null);
    try {
      const artifacts = await api.get<ArtifactsResponse>(
        `/api/generations/${project.generationJobId}/artifacts`
      );
      const targetUrl = artifacts.papercraft.pdf?.url ?? artifacts.model3d.glb?.url;
      if (targetUrl) {
        window.open(targetUrl, "_blank", "noopener,noreferrer");
      } else {
        setError("No downloadable artifact was found for this project.");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not fetch download link.");
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDeleteProject = async () => {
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

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">My Projects &amp; History</h1>
          <p className="mt-1 text-sm text-[var(--kami-muted)]">
            Search saved papercraft models, download blueprints, or monitor every 9-stage generation run.
          </p>
        </div>
        <Link href="/dashboard/new">
          <Button>
            <Sparkles size={15} aria-hidden="true" />
            New model
          </Button>
        </Link>
      </div>

      {/* Tabs */}
      {authStatus === "user" && (
        <div className="mt-6 flex gap-2 border-b border-[var(--kami-border)] pb-3" role="tablist">
          {(
            [
              ["projects", `Saved Projects (${projectsData?.projects.length ?? 0})`],
              ["history", `Generation Runs (${jobsData?.pagination.total ?? 0})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`rounded-lg px-4 py-2 text-sm font-bold transition-colors kami-focus ${
                tab === id
                  ? "bg-[#252525] text-[#d0f701] dark:bg-[#d0f701] dark:text-[#252525]"
                  : "text-[var(--kami-muted)] hover:bg-[var(--kami-surface-2)] hover:text-[var(--kami-ink)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {error && (
        <div className="mt-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}

      {loading && !jobsData && !projectsData ? (
        <div className="mt-8">
          <PageLoader />
        </div>
      ) : tab === "projects" && authStatus === "user" ? (
        <section className="mt-5">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search
                size={15}
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--kami-muted)]"
              />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search projects by title, category, or summary…"
                aria-label="Search saved projects"
                className="pl-9"
              />
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quality filter">
              {QUALITY_FILTERS.map((q) => (
                <button
                  key={q}
                  onClick={() => setQualityFilter(q)}
                  aria-pressed={qualityFilter === q}
                  className={`rounded-full px-3 py-1.5 text-xs font-bold transition-colors kami-focus ${
                    qualityFilter === q
                      ? "bg-[#252525] text-[#d0f701] dark:bg-[#d0f701] dark:text-[#252525]"
                      : "border border-[var(--kami-border)] bg-[var(--kami-surface)] text-[var(--kami-muted)] hover:text-[var(--kami-ink)]"
                  }`}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          {filteredProjects.length === 0 ? (
            <div className="mt-6">
              <EmptyState
                title={search || qualityFilter !== "ALL" ? "No matching projects" : "No saved projects yet"}
                description={
                  search || qualityFilter !== "ALL"
                    ? "Try clearing your search or quality filter."
                    : "Generate your first 3D papercraft model to save it here with full exports."
                }
                action={
                  <Link href="/dashboard/new">
                    <Button>Generate a model</Button>
                  </Link>
                }
              />
            </div>
          ) : (
            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredProjects.map((project) => (
                <Card key={project.id} className="flex flex-col justify-between gap-4">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#252525] text-[#d0f701]">
                        <Boxes size={18} aria-hidden="true" />
                      </span>
                      <Badge tone="info">{project.qualityLevel}</Badge>
                    </div>
                    <h2 className="mt-3 text-base font-extrabold tracking-tight">{project.title}</h2>
                    <p className="mt-1 line-clamp-2 text-xs text-[var(--kami-muted)]">
                      {project.subjectSummary}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-semibold text-[var(--kami-muted)]">
                      <span>{project.partsCount} parts</span>
                      <span>·</span>
                      <span>{project.totalSheets} A4 sheets</span>
                      <span>·</span>
                      <span>{formatBytes(project.totalStorageBytes)}</span>
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--kami-muted)]">
                      Saved {formatDate(project.createdAt)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 border-t border-[var(--kami-border)] pt-3">
                    <Link href={`/dashboard/generations/${project.generationJobId}`} className="flex-1">
                      <Button size="sm" className="w-full">
                        <FolderOpen size={14} aria-hidden="true" />
                        Open
                      </Button>
                    </Link>
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={downloadingId === project.id}
                      onClick={() => handleQuickDownload(project)}
                      aria-label={`Download ${project.title}`}
                    >
                      <Download size={14} aria-hidden="true" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setDeleteTarget(project)}
                      aria-label={`Delete ${project.title}`}
                      className="text-[var(--kami-danger)] hover:text-[var(--kami-danger)]"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="mt-5">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Status filters">
            {STATUS_FILTERS.map((filter) => (
              <button
                key={filter}
                onClick={() => {
                  setStatusFilter(filter);
                  setPage(1);
                }}
                aria-pressed={statusFilter === filter}
                className={`rounded-full px-3 py-1.5 text-xs font-bold transition-colors kami-focus ${
                  statusFilter === filter
                    ? "bg-[#252525] text-[#d0f701] dark:bg-[#d0f701] dark:text-[#252525]"
                    : "border border-[var(--kami-border)] bg-[var(--kami-surface)] text-[var(--kami-muted)] hover:text-[var(--kami-ink)]"
                }`}
              >
                {filter.replace(/_/g, " ")}
              </button>
            ))}
            <select
              aria-label="Sort order"
              value={sort}
              onChange={(event) => setSort(event.target.value as "newest" | "oldest")}
              className="kami-input w-auto"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </select>
          </div>

          {jobsData && jobsData.jobs.length === 0 ? (
            <div className="mt-8">
              <EmptyState
                title="No generations yet"
                description="Your generation runs will appear here with live status and results."
                action={
                  <Link href="/dashboard/new">
                    <Button>Start your first generation</Button>
                  </Link>
                }
              />
            </div>
          ) : (
            <ul className="mt-5 space-y-3">
              {jobsData?.jobs.map((job) => {
                const completed = job.status === "COMPLETED";
                return (
                  <li key={job.id}>
                    <Card className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge status={job.status} />
                          <span className="rounded-full bg-[var(--kami-surface-3)] px-2 py-0.5 text-[11px] font-bold text-[var(--kami-muted)]">
                            {job.qualityLevel}
                          </span>
                          {job.retryCount > 0 && (
                            <span className="text-[11px] font-semibold text-[var(--kami-warning)]">
                              retry #{job.retryCount}
                            </span>
                          )}
                        </div>
                        <p className="mt-1.5 text-sm text-[var(--kami-muted)]">
                          {formatDate(job.createdAt)}
                          {job.completedAt ? ` · completed ${formatDate(job.completedAt)}` : ""}
                          {job.status === "FAILED" && job.errorCode ? ` · ${job.errorCode}` : ""}
                        </p>
                        {job.userFacingError && (
                          <p className="mt-1 max-w-xl text-xs font-medium text-[var(--kami-danger)]">
                            {job.userFacingError}
                          </p>
                        )}
                        {!completed && job.status !== "CANCELED" && (
                          <div className="mt-2 max-w-xs">
                            <ProgressBar
                              value={job.currentStage}
                              max={9}
                              label={`Stage ${job.currentStage}/9`}
                            />
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {completed && (
                          <Link href={`/dashboard/generations/${job.id}`}>
                            <Button size="sm">
                              <FolderOpen size={14} aria-hidden="true" />
                              Open workbench
                            </Button>
                          </Link>
                        )}
                        {job.status === "FAILED" && job.isRetryEligible && (
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={retryingId === job.id}
                            onClick={() => handleRetry(job.id)}
                          >
                            <RotateCcw size={14} aria-hidden="true" />
                            Retry
                          </Button>
                        )}
                        {!completed && job.status !== "FAILED" && (
                          <Link href={`/dashboard/generations/${job.id}`}>
                            <Button size="sm" variant="secondary">
                              View progress
                            </Button>
                          </Link>
                        )}
                      </div>
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}

          {jobsData && jobsData.pagination.totalPages > 1 && (
            <nav className="mt-6 flex items-center justify-center gap-3" aria-label="Pagination">
              <Button
                size="sm"
                variant="secondary"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <span className="text-sm text-[var(--kami-muted)]">
                Page {jobsData.pagination.page} of {jobsData.pagination.totalPages}
              </span>
              <Button
                size="sm"
                variant="secondary"
                disabled={page >= jobsData.pagination.totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </nav>
          )}
        </section>
      )}

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete saved project?"
      >
        <p className="text-sm text-[var(--kami-muted)]">
          This permanently deletes{" "}
          <strong className="text-[var(--kami-ink)]">{deleteTarget?.title}</strong> and its stored
          3D/PDF artifacts, freeing one project slot.
        </p>
        <div className="mt-5 flex justify-end gap-3">
          <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
            Cancel
          </Button>
          <Button variant="danger" loading={deleting} onClick={handleDeleteProject}>
            Delete project
          </Button>
        </div>
      </Modal>
    </div>
  );
}
