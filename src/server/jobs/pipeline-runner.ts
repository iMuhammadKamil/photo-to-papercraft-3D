import "server-only";
import type { PrismaClient } from "@prisma/client";
import { getDbClient } from "@/server/db/client";
import { AppError } from "@/server/http/errors";
import {
  cancelGenerationJob,
  completeGenerationJob,
  completeJobStageWithCheckpoint,
  failJobStage,
  getGenerationJobById,
  startJobStage,
  type GenerationJobView,
  type JobCheckpointState,
  type RecordProviderUsageInput,
} from "@/server/jobs/job-service";
import type {
  GenerationStageCode,
  GenerationStageNumber,
} from "@/shared/types/domain";
import { dispatchTerminalJobNotifications } from "@/server/notifications/notification-service";

export type ExecutableStageNumber = Exclude<GenerationStageNumber, 9>;

export interface StageExecutionContext {
  job: GenerationJobView;
  stageNumber: ExecutableStageNumber;
  stageCode: GenerationStageCode;
  checkpoint: JobCheckpointState;
  db: PrismaClient;
}

export interface StageExecutionOutput {
  checkpointData?: Record<string, unknown>;
  providerUsed?: string | null;
  usage?: RecordProviderUsageInput;
}

export type StageExecutorFn = (
  ctx: StageExecutionContext
) => Promise<StageExecutionOutput>;

export type StageExecutorMap = Partial<
  Record<ExecutableStageNumber, StageExecutorFn>
>;

export class StageExecutionFailureError extends Error {
  public readonly errorCode: string;
  public readonly userFacingError: string;
  public readonly httpStatus?: number | null;
  public readonly forceNonRetryable?: boolean;
  public readonly providerUsed?: string | null;
  public readonly usage?: RecordProviderUsageInput;

  constructor(options: {
    errorCode: string;
    userFacingError: string;
    errorDetail?: string;
    httpStatus?: number | null;
    forceNonRetryable?: boolean;
    providerUsed?: string | null;
    usage?: RecordProviderUsageInput;
  }) {
    super(options.errorDetail ?? options.userFacingError);
    this.name = "StageExecutionFailureError";
    this.errorCode = options.errorCode;
    this.userFacingError = options.userFacingError;
    this.httpStatus = options.httpStatus;
    this.forceNonRetryable = options.forceNonRetryable;
    this.providerUsed = options.providerUsed;
    this.usage = options.usage;
  }
}

export type TerminalJobHook = (params: {
  job: GenerationJobView;
  terminalStatus: "COMPLETED" | "FAILED";
  db: PrismaClient;
}) => Promise<void>;

let registeredStageExecutors: StageExecutorMap = {};
let registeredTerminalHooks: TerminalJobHook[] = [];

/**
 * Allows Phase 4/5 Vision, Learning, Image-to-3D, Geometry, Papercraft, and
 * Validation engines (or tests) to register stage handlers without altering
 * the job runner.
 */
export function registerStageExecutors(executors: StageExecutorMap): void {
  registeredStageExecutors = { ...registeredStageExecutors, ...executors };
}

/** Exposes the currently registered executors (for conditional bootstrap). */
export function getRegisteredStageExecutors(): StageExecutorMap {
  return registeredStageExecutors;
}

export function resetStageExecutorsForTests(): void {
  registeredStageExecutors = {};
}

export function registerTerminalJobHook(hook: TerminalJobHook): void {
  registeredTerminalHooks.push(hook);
}

export function resetTerminalJobHooksForTests(): void {
  registeredTerminalHooks = [];
}

async function fireTerminalHooks(
  job: GenerationJobView,
  terminalStatus: "COMPLETED" | "FAILED",
  db: PrismaClient,
  extraHook?: TerminalJobHook
): Promise<void> {
  try {
    await dispatchTerminalJobNotifications({ job, terminalStatus, db });
  } catch {
    // Built-in notification dispatch must never corrupt a persisted terminal job state.
  }

  const hooks = extraHook
    ? [...registeredTerminalHooks, extraHook]
    : registeredTerminalHooks;
  for (const hook of hooks) {
    try {
      await hook({ job, terminalStatus, db });
    } catch {
      // Notification/side-effect hooks must never corrupt a persisted terminal job state.
    }
  }
}

/**
 * Atomically claims a `PENDING` job (`PENDING -> IN_PROGRESS`) so duplicate
 * webhook/queue deliveries never execute the same job concurrently.
 */
export async function claimPendingGenerationJob(
  jobId: string,
  db: Pick<PrismaClient, "generationJob"> = getDbClient(),
  now: Date = new Date()
): Promise<boolean> {
  const claimed = await db.generationJob.updateMany({
    where: {
      id: jobId,
      status: "PENDING",
    },
    data: {
      status: "IN_PROGRESS",
      startedAt: now,
    },
  });
  return claimed.count === 1;
}

const EXECUTABLE_STAGES: readonly ExecutableStageNumber[] = [
  1, 2, 3, 4, 5, 6, 7, 8,
];

/**
 * Executes a `GenerationJob` through stages `resumeFromStage..9`:
 * - Atomically claims `PENDING -> IN_PROGRESS` (returns `{ claimed: false }` on
 *   duplicate delivery or already-running/canceled/completed jobs).
 * - Skips any stage already marked `COMPLETED` (`startJobStage` invariant),
 *   guaranteeing paid AI stages never execute twice across retries.
 * - Halts immediately if the job is canceled mid-flight.
 * - Maps thrown errors cleanly to `failJobStage` with Master Plan §4.2 / §15.2
 *   retry eligibility classification.
 */
export async function runGenerationPipeline(params: {
  jobId: string;
  resumeFromStage?: GenerationStageNumber;
  executors?: StageExecutorMap;
  onTerminal?: TerminalJobHook;
  db?: PrismaClient;
}): Promise<{
  claimed: boolean;
  job: GenerationJobView;
}> {
  const db = params.db ?? getDbClient();
  const claimed = await claimPendingGenerationJob(params.jobId, db);
  if (!claimed) {
    const existing = await getGenerationJobById(params.jobId, db);
    return { claimed: false, job: existing };
  }

  const executors: StageExecutorMap = {
    ...registeredStageExecutors,
    ...(params.executors ?? {}),
  };

  const startFrom = params.resumeFromStage ?? 1;

  for (const stageNum of EXECUTABLE_STAGES) {
    if (stageNum < startFrom) continue;

    // Re-check for external cancellation before starting next stage
    const liveCheck = await getGenerationJobById(params.jobId, db);
    if (liveCheck.status === "CANCELED") {
      return { claimed: true, job: liveCheck };
    }

    const started = await startJobStage({
      jobId: params.jobId,
      stageNumber: stageNum,
      db,
    });

    if (started.skippedCompleted) {
      continue;
    }

    const stageMeta = started.job.stages.find(
      (s) => s.stageNumber === stageNum
    );
    const stageCode = (stageMeta?.stageCode ??
      "IMAGE_UPLOADING") as GenerationStageCode;

    const executor = executors[stageNum];
    if (!executor) {
      const failed = await failJobStage({
        jobId: params.jobId,
        stageNumber: stageNum,
        errorCode: "STAGE_EXECUTOR_UNAVAILABLE",
        userFacingError:
          "This generation stage is temporarily unavailable. Please try again later.",
        errorDetail: `No stage executor registered for stage ${stageNum} (${stageCode}).`,
        httpStatus: 503,
        db,
      });
      await fireTerminalHooks(failed, "FAILED", db, params.onTerminal);
      return { claimed: true, job: failed };
    }

    try {
      const output = await executor({
        job: started.job,
        stageNumber: stageNum,
        stageCode,
        checkpoint: started.job.checkpoint,
        db,
      });

      await completeJobStageWithCheckpoint({
        jobId: params.jobId,
        stageNumber: stageNum,
        checkpointData: output.checkpointData,
        providerUsed: output.providerUsed,
        usage: output.usage,
        db,
      });
    } catch (err) {
      if (err instanceof StageExecutionFailureError) {
        const failed = await failJobStage({
          jobId: params.jobId,
          stageNumber: stageNum,
          errorCode: err.errorCode,
          userFacingError: err.userFacingError,
          errorDetail: err.message,
          httpStatus: err.httpStatus,
          forceNonRetryable: err.forceNonRetryable,
          providerUsed: err.providerUsed,
          usage: err.usage,
          db,
        });
        await fireTerminalHooks(failed, "FAILED", db, params.onTerminal);
        return { claimed: true, job: failed };
      }

      if (err instanceof AppError) {
        const failed = await failJobStage({
          jobId: params.jobId,
          stageNumber: stageNum,
          errorCode: err.code,
          userFacingError: err.message,
          errorDetail: err.message,
          httpStatus: err.statusCode,
          forceNonRetryable: !err.retryable && err.statusCode < 500,
          db,
        });
        await fireTerminalHooks(failed, "FAILED", db, params.onTerminal);
        return { claimed: true, job: failed };
      }

      const detail = err instanceof Error ? err.message : "Unknown stage error";
      const failed = await failJobStage({
        jobId: params.jobId,
        stageNumber: stageNum,
        errorCode: "STAGE_EXECUTION_ERROR",
        userFacingError:
          "An unexpected processing error occurred during generation. You can safely retry.",
        errorDetail: detail,
        httpStatus: 500,
        db,
      });
      await fireTerminalHooks(failed, "FAILED", db, params.onTerminal);
      return { claimed: true, job: failed };
    }
  }

  // Final check before committing Stage 9 & consuming user monthly quota
  const beforeFinal = await getGenerationJobById(params.jobId, db);
  if (beforeFinal.status === "CANCELED") {
    return { claimed: true, job: beforeFinal };
  }

  const completed = await completeGenerationJob({
    jobId: params.jobId,
    db,
  });
  if (completed.transitionedNow) {
    await fireTerminalHooks(completed.job, "COMPLETED", db, params.onTerminal);
  }
  return { claimed: true, job: completed.job };
}

export { cancelGenerationJob };
