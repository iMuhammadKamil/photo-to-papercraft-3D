"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RotateCcw, FolderOpen } from "lucide-react";
import { api, ApiError, formatDate } from "@/lib/api-client";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  PageLoader,
  ProgressBar,
  StatusBadge,
} from "@/components/ui";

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

const STATUS_FILTERS = ["ALL", "PENDING", "IN_PROGRESS", "COMPLETED", "FAILED", "CANCELED"] as const;

export default function GenerationHistoryPage() {
  const [data, setData] = useState<HistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<(typeof STATUS_FILTERS)[number]>("ALL");
  const [sort, setSort] = useState<"newest" | "oldest">("newest");
  const [page, setPage] = useState(1);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    // Yield before writing state so the mount effect never sets state synchronously.
    await Promise.resolve();
    setLoading(true);
    setError(null);
    try {
      setData(
        await api.get<HistoryResponse>(
          `/api/generations?page=${page}&pageSize=10&status=${status}&sort=${sort}`
        )
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load your generation history.");
    } finally {
      setLoading(false);
    }
  }, [page, status, sort]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async data fetch, no sync cascade
    void load();
  }, [load]);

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

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-extrabold tracking-tight">Generation history</h1>
      <p className="mt-1 text-sm text-[var(--kami-muted)]">
        Every generation run — filter by status, reopen completed projects, retry failed stages.
      </p>

      <div className="mt-5 flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
        {STATUS_FILTERS.map((filter) => (
          <button
            key={filter}
            onClick={() => {
              setStatus(filter);
              setPage(1);
            }}
            aria-pressed={status === filter}
            className={`rounded-full px-3 py-1.5 text-xs font-bold transition-colors kami-focus ${
              status === filter
                ? "bg-[var(--kami-accent-surface)] text-white"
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

      {error && (
        <div className="mt-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}

      {loading && !data ? (
        <div className="mt-8">
          <PageLoader />
        </div>
      ) : data && data.jobs.length === 0 ? (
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
          {data?.jobs.map((job) => {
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
                      {job.status === "FAILED" && job.errorCode
                        ? ` · ${job.errorCode}`
                        : ""}
                    </p>
                    {job.userFacingError && (
                      <p className="mt-1 max-w-xl text-xs font-medium text-[var(--kami-danger)]">
                        {job.userFacingError}
                      </p>
                    )}
                    {!completed && job.status !== "CANCELED" && (
                      <div className="mt-2 max-w-xs">
                        <ProgressBar value={job.currentStage} max={9} label={`Stage ${job.currentStage}/9`} />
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

      {data && data.pagination.totalPages > 1 && (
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
            Page {data.pagination.page} of {data.pagination.totalPages}
          </span>
          <Button
            size="sm"
            variant="secondary"
            disabled={page >= data.pagination.totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}
