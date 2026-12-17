import "server-only";
import type { NextRequest } from "next/server";
import { getCurrentAuth } from "@/server/auth/current-auth";
import { REQUEST_ID_HEADER } from "@/server/config/constants";
import { getDbClient } from "@/server/db/client";
import {
  apiErrorFromUnknown,
  resolveRequestId,
} from "@/server/http/api-response";
import {
  assertJobAccess,
  getGenerationJobById,
  type GenerationJobView,
} from "@/server/jobs/job-service";
import { resolveBrowserNotificationDescriptor } from "@/server/notifications/notification-service";
import { uuidSchema } from "@/shared/schemas/common.schema";

export const SSE_PROGRESS_CONSTANTS = {
  DEFAULT_POLL_INTERVAL_MS: 800,
  MAX_STREAM_DURATION_MS: 5 * 60 * 1000, // 5 minutes per SSE connection (client EventSource auto-reconnects)
} as const;

function isTerminalJobStatus(status: GenerationJobView["status"]): boolean {
  return (
    status === "COMPLETED" || status === "FAILED" || status === "CANCELED"
  );
}

function buildJobProgressFingerprint(job: GenerationJobView): string {
  return JSON.stringify({
    status: job.status,
    currentStage: job.currentStage,
    retryCount: job.retryCount,
    errorCode: job.errorCode,
    stages: job.stages.map((s) => [s.stageNumber, s.status, s.attemptCount]),
  });
}

function formatSseEvent(event: string, payload: unknown): Uint8Array {
  const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  return new TextEncoder().encode(frame);
}

export async function GET(
  request: NextRequest,
  nextCtx?: { params?: Promise<{ jobId: string }> | { jobId: string } }
): Promise<Response> {
  const requestId = resolveRequestId(request.headers);

  try {
    const resolvedParams = nextCtx?.params
      ? await nextCtx.params
      : { jobId: "" };
    const jobId = uuidSchema.parse(resolvedParams.jobId);
    const db = getDbClient();

    const [auth, initialJob] = await Promise.all([
      getCurrentAuth(request, db),
      getGenerationJobById(jobId, db),
    ]);

    assertJobAccess(initialJob, auth);
    const viewerUserId = auth.kind === "user" ? auth.user.id : null;

    const pollMs = SSE_PROGRESS_CONSTANTS.DEFAULT_POLL_INTERVAL_MS;
    const deadlineMs =
      Date.now() + SSE_PROGRESS_CONSTANTS.MAX_STREAM_DURATION_MS;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;

    const cleanup = () => {
      closed = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let lastFingerprint = buildJobProgressFingerprint(initialJob);

        controller.enqueue(
          formatSseEvent("progress", { job: initialJob, requestId })
        );

        if (isTerminalJobStatus(initialJob.status)) {
          void resolveBrowserNotificationDescriptor({
            job: initialJob,
            viewerUserId,
            db,
          })
            .catch(() => ({ eligible: false }))
            .then((browserNotification) => {
              controller.enqueue(
                formatSseEvent("complete", {
                  jobId: initialJob.id,
                  status: initialJob.status,
                  browserNotification,
                })
              );
              cleanup();
              controller.close();
            });
          return;
        }

        request.signal.addEventListener("abort", () => {
          cleanup();
          try {
            controller.close();
          } catch {
            // Stream already closed
          }
        });

        const pollNext = async () => {
          if (closed || request.signal.aborted) return;

          if (Date.now() >= deadlineMs) {
            controller.enqueue(formatSseEvent("reconnect", { jobId }));
            cleanup();
            controller.close();
            return;
          }

          try {
            const latestJob = await getGenerationJobById(jobId, db);
            if (closed || request.signal.aborted) return;

            const nextFingerprint = buildJobProgressFingerprint(latestJob);
            if (nextFingerprint !== lastFingerprint) {
              lastFingerprint = nextFingerprint;
              controller.enqueue(
                formatSseEvent("progress", { job: latestJob, requestId })
              );
            }

            if (isTerminalJobStatus(latestJob.status)) {
              const browserNotification =
                await resolveBrowserNotificationDescriptor({
                  job: latestJob,
                  viewerUserId,
                  db,
                }).catch(() => ({ eligible: false }));
              controller.enqueue(
                formatSseEvent("complete", {
                  jobId: latestJob.id,
                  status: latestJob.status,
                  browserNotification,
                })
              );
              cleanup();
              controller.close();
              return;
            }
          } catch {
            if (!closed && !request.signal.aborted) {
              controller.enqueue(
                formatSseEvent("error", {
                  code: "STREAM_POLL_ERROR",
                  retryable: true,
                })
              );
            }
            cleanup();
            try {
              controller.close();
            } catch {
              // Ignore already-closed stream
            }
            return;
          }

          if (!closed && !request.signal.aborted) {
            timer = setTimeout(() => {
              void pollNext();
            }, pollMs);
          }
        };

        timer = setTimeout(() => {
          void pollNext();
        }, pollMs);
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        [REQUEST_ID_HEADER]: requestId,
      },
    });
  } catch (err) {
    return apiErrorFromUnknown(err, { requestId });
  }
}
