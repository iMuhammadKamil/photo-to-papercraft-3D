"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { RotateCcw, CheckCircle2, Circle, LoaderCircle, XCircle } from "lucide-react";
import { api, ApiError } from "@/lib/api-client";
import {
  Alert,
  Button,
  Card,
  ErrorState,
  PageLoader,
  ProgressBar,
  StatusBadge,
} from "@/components/ui";
import { ArtifactWorkbench } from "@/components/workbench/ArtifactWorkbench";

interface StageView {
  stageNumber: number;
  stageLabel: string;
  stageCode: string;
  status: string;
  providerUsed: string | null;
  errorDetail: string | null;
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
  stages: StageView[];
}

type ConnectionPhase = "connecting" | "live" | "reconnecting" | "closed";

const STAGE_LABELS: Record<number, string> = {
  1: "Image uploading",
  2: "AI image analysis",
  3: "Provider selection",
  4: "3D model generation",
  5: "Geometry processing",
  6: "Papercraft sheets",
  7: "Assembly guide",
  8: "Artifact storage",
  9: "Completion",
};

function StageIcon({ status }: { status: string }) {
  if (status === "COMPLETED")
    return <CheckCircle2 size={17} className="text-[var(--kami-success)]" aria-hidden="true" />;
  if (status === "IN_PROGRESS")
    return <LoaderCircle size={17} className="animate-spin text-[var(--kami-accent-text)]" aria-hidden="true" />;
  if (status === "FAILED")
    return <XCircle size={17} className="text-[var(--kami-danger)]" aria-hidden="true" />;
  return <Circle size={17} className="text-[var(--kami-muted)]" aria-hidden="true" />;
}

export default function GenerationProgressPage() {
  const params = useParams<{ jobId: string }>();
  const jobId = params?.jobId ?? "";

  const [job, setJob] = useState<JobView | null>(null);
  const [phase, setPhase] = useState<ConnectionPhase>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const sourceRef = useRef<EventSource | null>(null);
  const connectRef = useRef<() => void>(() => undefined);

  const connect = useCallback(() => {
    if (!jobId) return;
    sourceRef.current?.close();
    setPhase("connecting");

    const source = new EventSource(`/api/generations/${jobId}/stream`);
    sourceRef.current = source;

    source.addEventListener("progress", (event) => {
      try {
        const payload = JSON.parse((event as MessageEvent).data) as { job: JobView };
        setJob(payload.job);
        setPhase("live");
      } catch {
        // Ignore malformed frame; next poll will correct state.
      }
    });

    source.addEventListener("complete", () => {
      setPhase("closed");
      source.close();
      // Fetch the final job state (SSE 'complete' carries only status).
      api
        .get<{ job: JobView }>(`/api/generations/${jobId}`)
        .then((result) => setJob(result.job))
        .catch(() => undefined);
    });

    source.addEventListener("reconnect", () => {
      setPhase("reconnecting");
      source.close();
      window.setTimeout(() => connectRef.current(), 500);
    });

    source.addEventListener("error", () => {
      // EventSource auto-reconnects on transport errors; cap the phase label.
      setPhase((current) => (current === "closed" ? current : "reconnecting"));
    });
  }, [jobId]);

  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  useEffect(() => {
    if (!jobId) return;
    // SSE bootstrap effect: state updates arrive from async stream events.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async stream handling, no sync render cascade
    connect();
    return () => {
      sourceRef.current?.close();
      sourceRef.current = null;
    };
  }, [jobId, connect]);

  const handleRetry = async () => {
    setRetrying(true);
    setError(null);
    try {
      await api.post(`/api/generations/${jobId}/retry`);
      await new Promise((resolve) => setTimeout(resolve, 400));
      connectRef.current();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Retry failed. Please try again.");
    } finally {
      setRetrying(false);
    }
  };

  const handleCancel = async () => {
    setCanceling(true);
    setError(null);
    try {
      await api.post(`/api/generations/${jobId}/cancel`);
      const result = await api.get<{ job: JobView }>(`/api/generations/${jobId}`);
      setJob(result.job);
      setPhase("closed");
      sourceRef.current?.close();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not cancel this job.");
    } finally {
      setCanceling(false);
    }
  };

  const router = useRouter();

  if (!jobId) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <ErrorState
          message="Generation job not found."
          retry={() => router.push("/dashboard/history")}
        />
      </div>
    );
  }

  if (!job) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <PageLoader label="Loading generation…" />
      </div>
    );
  }

  if (job.status === "COMPLETED") {
    return <ArtifactWorkbench jobId={jobId} />;
  }

  const completedStages = job.stages.filter((stage) => stage.status === "COMPLETED").length;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">Building your paper model</h1>
          <p className="mt-1 text-sm text-[var(--kami-muted)]">
            {job.qualityLevel === "SIMPLE" ? "Easy" : job.qualityLevel === "DETAILED" ? "Hard" : "Medium"} difficulty
            {job.retryCount > 0 ? ` · retry #${job.retryCount}` : ""}
            {(job.status === "PENDING" || job.status === "IN_PROGRESS")
              ? " · Safe to close this page — your model will keep building."
              : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge status={job.status} />
          <span className="text-xs font-semibold text-[var(--kami-muted)]" role="status">
            {phase === "live" && "Live"}
            {phase === "connecting" && "Connecting…"}
            {phase === "reconnecting" && "Reconnecting…"}
            {phase === "closed" && "Stream closed"}
          </span>
        </div>
      </div>

      <div className="mt-5">
        <ProgressBar
          value={job.status === "COMPLETED" ? 9 : completedStages}
          max={9}
          label="Build steps"
        />
      </div>

      {job.status === "FAILED" && (
        <div className="mt-5 space-y-4">
          <Alert tone="danger">
            {job.userFacingError ?? "The generation failed. You can retry from the last completed stage."}
          </Alert>
          {job.isRetryEligible && (
            <Button loading={retrying} onClick={handleRetry}>
              <RotateCcw size={15} aria-hidden="true" />
              Retry generation
            </Button>
          )}
        </div>
      )}

      {(job.status === "PENDING" || job.status === "IN_PROGRESS") && (
        <div className="mt-5">
          <Button variant="secondary" loading={canceling} onClick={handleCancel}>
            <XCircle size={15} aria-hidden="true" />
            Cancel generation
          </Button>
        </div>
      )}

      {job.status === "CANCELED" && (
        <div className="mt-5">
          <Alert tone="warning">
            This generation was canceled. Completed stages and checkpoints are preserved — you can
            start a new generation any time.
          </Alert>
        </div>
      )}

      {error && (
        <div className="mt-5">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}

      <Card className="mt-6">
        <ol className="divide-y divide-dashed divide-[var(--kami-border)]">
          {job.stages.map((stage) => (
            <li
              key={stage.stageNumber}
              className={`flex items-start gap-3 rounded-lg px-3 py-2.5 ${
                stage.status === "IN_PROGRESS" ? "bg-[color-mix(in_srgb,var(--kami-vermilion)_8%,transparent)]" : ""
              }`}
            >
              <span className="mt-0.5">
                <StageIcon status={stage.status} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">
                  <span className="mr-2 text-xs font-bold text-[var(--kami-muted)]">
                    {stage.stageNumber}.
                  </span>
                  {STAGE_LABELS[stage.stageNumber] ?? stage.stageLabel}
                </p>
                {stage.providerUsed && (
                  <p className="text-xs text-[var(--kami-muted)]">
                    provider: {stage.providerUsed}
                  </p>
                )}
                {stage.status === "FAILED" && stage.errorDetail && (
                  <p className="mt-1 break-words text-xs text-[var(--kami-danger)]">
                    {stage.errorDetail}
                  </p>
                )}
              </div>
              <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--kami-muted)]">
                {stage.status === "IN_PROGRESS" ? "running" : stage.status.toLowerCase()}
              </span>
            </li>
          ))}
        </ol>
      </Card>

      <p className="mt-6 text-center text-xs text-[var(--kami-muted)]">
        You can leave this page — progress keeps running.{" "}
        <Link href="/dashboard/history" className="font-semibold text-[var(--kami-accent-text)] hover:underline kami-focus">
          View history
        </Link>
      </p>
    </div>
  );
}
