import "server-only";
import {
  Prisma,
  type AiEngineType,
  type GenerationJobStatus,
  type GenerationStageStatus,
  type PrismaClient,
  type QualityLevel,
} from "@prisma/client";
import type { CurrentAuth } from "@/server/auth/current-auth";
import { getDbClient } from "@/server/db/client";
import { withDbTransaction } from "@/server/db/transactions";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "@/server/http/errors";
import {
  buildInitialJobStages,
  isEligibleTransientProviderFailure,
} from "@/server/jobs/contracts";
import { consumeMonthlyGenerationQuota } from "@/server/quotas/quota-service";
import {
  GENERATION_STAGES,
  type GenerationStageCode,
  type GenerationStageNumber,
} from "@/shared/types/domain";

export const JOB_ENGINE_CONSTANTS = {
  MAX_JOB_RETRIES: 3,
} as const;

export type StageCheckpointMap = Partial<
  Record<GenerationStageCode, Record<string, unknown>>
>;

export interface JobCheckpointState {
  stages: StageCheckpointMap;
  lastCompletedStage?: GenerationStageNumber;
}

export interface CreateGenerationJobInput {
  uploadedImageId: string;
  qualityLevel: QualityLevel;
  userId?: string | null;
  guestSessionId?: string | null;
  markUploadStageCompleted?: boolean;
  uploadStageCheckpoint?: Record<string, unknown>;
}

export interface RecordProviderUsageInput {
  engineType: AiEngineType;
  providerName: string;
  isBackupFailover?: boolean;
  unitsConsumed?: number | null;
  costUsd?: number | string;
  httpStatus?: number | null;
  succeeded: boolean;
}

export interface GenerationJobView {
  id: string;
  userId: string | null;
  guestSessionId: string | null;
  uploadedImageId: string;
  qualityLevel: QualityLevel;
  status: GenerationJobStatus;
  currentStage: number;
  isRetryEligible: boolean;
  retryCount: number;
  errorCode: string | null;
  userFacingError: string | null;
  checkpoint: JobCheckpointState;
  totalCostUsd: string;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  stages: Array<{
    stageNumber: number;
    stageCode: string;
    stageLabel: string;
    status: GenerationStageStatus;
    providerUsed: string | null;
    attemptCount: number;
    durationMs: number | null;
    errorDetail: string | null;
    startedAt: Date | null;
    completedAt: Date | null;
  }>;
}

export function getStageMeta(stageNumber: GenerationStageNumber): {
  number: GenerationStageNumber;
  code: GenerationStageCode;
  label: string;
} {
  const meta = GENERATION_STAGES.find((s) => s.number === stageNumber);
  if (!meta) {
    throw new ValidationError(`Invalid generation stage number: ${stageNumber}`);
  }
  return meta;
}

export function normalizeCheckpointJson(raw: unknown): JobCheckpointState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { stages: {} };
  }
  const obj = raw as Record<string, unknown>;
  const stages =
    obj.stages && typeof obj.stages === "object" && !Array.isArray(obj.stages)
      ? (obj.stages as StageCheckpointMap)
      : {};
  const lastCompletedStage =
    typeof obj.lastCompletedStage === "number" &&
    obj.lastCompletedStage >= 1 &&
    obj.lastCompletedStage <= 9
      ? (obj.lastCompletedStage as GenerationStageNumber)
      : undefined;
  return { stages: { ...stages }, lastCompletedStage };
}

export function formatJobView(row: {
  id: string;
  userId: string | null;
  guestSessionId: string | null;
  uploadedImageId: string;
  qualityLevel: QualityLevel;
  status: GenerationJobStatus;
  currentStage: number;
  isRetryEligible: boolean;
  retryCount: number;
  errorCode: string | null;
  userFacingError: string | null;
  checkpointJson: Prisma.JsonValue | null;
  totalCostUsd: Prisma.Decimal | number | string;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  stages: Array<{
    stageNumber: number;
    stageCode: string;
    stageLabel: string;
    status: GenerationStageStatus;
    providerUsed: string | null;
    attemptCount: number;
    durationMs: number | null;
    errorDetail: string | null;
    startedAt: Date | null;
    completedAt: Date | null;
  }>;
}): GenerationJobView {
  return {
    id: row.id,
    userId: row.userId,
    guestSessionId: row.guestSessionId,
    uploadedImageId: row.uploadedImageId,
    qualityLevel: row.qualityLevel,
    status: row.status,
    currentStage: row.currentStage,
    isRetryEligible: row.isRetryEligible,
    retryCount: row.retryCount,
    errorCode: row.errorCode,
    userFacingError: row.userFacingError,
    checkpoint: normalizeCheckpointJson(row.checkpointJson),
    totalCostUsd: String(row.totalCostUsd),
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    stages: [...row.stages].sort((a, b) => a.stageNumber - b.stageNumber),
  };
}

const JOB_INCLUDE_STAGES = {
  stages: {
    orderBy: { stageNumber: "asc" as const },
    select: {
      stageNumber: true,
      stageCode: true,
      stageLabel: true,
      status: true,
      providerUsed: true,
      attemptCount: true,
      durationMs: true,
      errorDetail: true,
      startedAt: true,
      completedAt: true,
    },
  },
};

/**
 * Lists a caller's generation jobs (owner user or guest session) with
 * optional status filter, pagination and ordering. Powers the dashboard
 * history view.
 */
export async function listGenerationJobs(params: {
  userId: string | null;
  guestSessionId: string | null;
  status?: GenerationJobStatus;
  page: number;
  pageSize: number;
  sort?: "newest" | "oldest";
  db?: PrismaClient;
}): Promise<{ jobs: GenerationJobView[]; total: number }> {
  const db = params.db ?? getDbClient();
  const ownerWhere = params.userId
    ? { userId: params.userId }
    : { guestSessionId: params.guestSessionId };
  const where: Prisma.GenerationJobWhereInput = {
    ...ownerWhere,
    ...(params.status ? { status: params.status } : {}),
  };

  const [rows, total] = await Promise.all([
    db.generationJob.findMany({
      where,
      orderBy: { createdAt: params.sort === "oldest" ? "asc" : "desc" },
      skip: (params.page - 1) * params.pageSize,
      take: params.pageSize,
      include: JOB_INCLUDE_STAGES,
    }),
    db.generationJob.count({ where }),
  ]);

  return { jobs: rows.map((row) => formatJobView(row)), total };
}

/**
 * Ownership & RBAC guard for generation jobs:
 * - Registered user jobs: accessible only to the owning `userId` or `ADMIN`.
 * - Guest jobs: accessible only to the matching `guestSessionId` or `ADMIN`.
 * - Mutation actions (`forMutation: true`) additionally forbid `ADMIN` from
 *   mutating someone else's job unless `allowAdminMutation` is true (§16.5).
 */
export function assertJobAccess(
  job: { userId: string | null; guestSessionId: string | null },
  auth: CurrentAuth,
  options: { allowAdmin?: boolean } = {}
): { accessMode: "owner-user" | "owner-guest" | "admin" } {
  const allowAdmin = options.allowAdmin ?? true;

  if (auth.kind === "anonymous") {
    throw new UnauthorizedError(
      "Authentication or an active guest session is required to access this generation job."
    );
  }

  if (auth.kind === "user") {
    if (job.userId && job.userId === auth.user.id) {
      return { accessMode: "owner-user" };
    }
    if (allowAdmin && auth.user.role === "ADMIN") {
      return { accessMode: "admin" };
    }
    throw new ForbiddenError(
      "You do not have permission to access this generation job."
    );
  }

  // auth.kind === "guest"
  if (job.guestSessionId && job.guestSessionId === auth.guest.id) {
    return { accessMode: "owner-guest" };
  }

  throw new ForbiddenError(
    "You do not have permission to access this generation job."
  );
}

/**
 * Creates a `GenerationJob` with its locked `qualityLevel` (§3.3) and all 9
 * canonical `GenerationJobStage` rows (`Stage 1..9`) inside one transaction.
 * Does NOT consume monthly quota upfront — failed jobs never consume a user's
 * monthly successful-generation quota (§9.3).
 */
export async function createGenerationJob(
  input: CreateGenerationJobInput,
  db: PrismaClient = getDbClient(),
  now: Date = new Date()
): Promise<GenerationJobView> {
  const hasUser = Boolean(input.userId);
  const hasGuest = Boolean(input.guestSessionId);
  if (hasUser === hasGuest) {
    throw new ValidationError(
      "Exactly one of userId or guestSessionId must own a generation job."
    );
  }

  const initialStages = buildInitialJobStages().map((s) => {
    if (input.markUploadStageCompleted && s.stageNumber === 1) {
      return {
        ...s,
        status: "COMPLETED" as const,
        attemptCount: 1,
        durationMs: 0,
        startedAt: now,
        completedAt: now,
      };
    }
    return s;
  });

  const initialCheckpoint: JobCheckpointState = input.markUploadStageCompleted
    ? {
        stages: {
          IMAGE_UPLOADING: input.uploadStageCheckpoint ?? { uploaded: true },
        },
        lastCompletedStage: 1,
      }
    : { stages: {} };

  const created = await withDbTransaction(
    async (tx) =>
      tx.generationJob.create({
        data: {
          userId: input.userId ?? null,
          guestSessionId: input.guestSessionId ?? null,
          uploadedImageId: input.uploadedImageId,
          qualityLevel: input.qualityLevel,
          status: "PENDING",
          currentStage: input.markUploadStageCompleted ? 2 : 1,
          checkpointJson: initialCheckpoint as unknown as Prisma.InputJsonValue,
          stages: {
            create: initialStages,
          },
        },
        include: JOB_INCLUDE_STAGES,
      }),
    {},
    db
  );

  return formatJobView(created);
}

export async function getGenerationJobById(
  jobId: string,
  db: PrismaClient = getDbClient()
): Promise<GenerationJobView> {
  const row = await db.generationJob.findUnique({
    where: { id: jobId },
    include: JOB_INCLUDE_STAGES,
  });
  if (!row) {
    throw new NotFoundError("Generation job not found.");
  }
  return formatJobView(row);
}

/**
 * Transitions a stage to `IN_PROGRESS` ONLY if it is not already `COMPLETED`.
 * Duplicate-charge invariant (§13.1, §14, §15.2):
 * - If the stage is already `COMPLETED` (e.g. from a previous attempt before a
 *   downstream failure), returns `{ skippedCompleted: true, stageCheckpoint }`
 *   without incrementing `attemptCount` or allowing the caller to re-invoke any
 *   paid external AI provider.
 */
export async function startJobStage(params: {
  jobId: string;
  stageNumber: GenerationStageNumber;
  providerUsed?: string | null;
  db?: PrismaClient;
  now?: Date;
}): Promise<{
  skippedCompleted: boolean;
  stageCheckpoint: Record<string, unknown> | undefined;
  job: GenerationJobView;
}> {
  const db = params.db ?? getDbClient();
  const now = params.now ?? new Date();
  const stageMeta = getStageMeta(params.stageNumber);

  return withDbTransaction(
    async (tx) => {
      const jobRow = await tx.generationJob.findUnique({
        where: { id: params.jobId },
        include: JOB_INCLUDE_STAGES,
      });
      if (!jobRow) {
        throw new NotFoundError("Generation job not found.");
      }
      if (jobRow.status === "CANCELED" || jobRow.status === "COMPLETED") {
        throw new ConflictError(
          `Cannot start stage ${params.stageNumber} on a ${jobRow.status} job.`
        );
      }

      const checkpoint = normalizeCheckpointJson(jobRow.checkpointJson);
      const stageRow = jobRow.stages.find(
        (s) => s.stageNumber === params.stageNumber
      );
      if (!stageRow) {
        throw new NotFoundError(
          `Stage ${params.stageNumber} missing for job ${params.jobId}.`
        );
      }

      // Never re-run a stage that already succeeded
      if (stageRow.status === "COMPLETED") {
        return {
          skippedCompleted: true,
          stageCheckpoint: checkpoint.stages[stageMeta.code],
          job: formatJobView(jobRow),
        };
      }

      await tx.generationJobStage.update({
        where: {
          jobId_stageNumber: {
            jobId: params.jobId,
            stageNumber: params.stageNumber,
          },
        },
        data: {
          status: "IN_PROGRESS",
          attemptCount: { increment: 1 },
          providerUsed: params.providerUsed ?? stageRow.providerUsed,
          errorDetail: null,
          startedAt: now,
          completedAt: null,
        },
      });

      const updatedJob = await tx.generationJob.update({
        where: { id: params.jobId },
        data: {
          status: "IN_PROGRESS",
          currentStage: params.stageNumber,
          startedAt: jobRow.startedAt ?? now,
          errorCode: null,
          userFacingError: null,
          isRetryEligible: false,
        },
        include: JOB_INCLUDE_STAGES,
      });

      return {
        skippedCompleted: false,
        stageCheckpoint: checkpoint.stages[stageMeta.code],
        job: formatJobView(updatedJob),
      };
    },
    {},
    db
  );
}

/**
 * Records a provider usage ledger entry and atomically increments `totalCostUsd`
 * on the parent `GenerationJob` for accurate §16.3 cost accounting.
 */
export async function recordProviderUsageInJob(params: {
  jobId: string;
  usage: RecordProviderUsageInput;
  db?: PrismaClient;
}): Promise<void> {
  const db = params.db ?? getDbClient();
  const costDecimal = new Prisma.Decimal(params.usage.costUsd ?? 0);

  await withDbTransaction(
    async (tx) => {
      await tx.providerUsageLedger.create({
        data: {
          jobId: params.jobId,
          engineType: params.usage.engineType,
          providerName: params.usage.providerName,
          isBackupFailover: params.usage.isBackupFailover ?? false,
          unitsConsumed: params.usage.unitsConsumed ?? null,
          costUsd: costDecimal,
          httpStatus: params.usage.httpStatus ?? null,
          succeeded: params.usage.succeeded,
        },
      });

      if (costDecimal.gt(0)) {
        await tx.generationJob.update({
          where: { id: params.jobId },
          data: {
            totalCostUsd: { increment: costDecimal },
          },
        });
      }
    },
    {},
    db
  );
}

/**
 * Marks a stage (`1..8`) `COMPLETED` and merges its output artifacts into
 * `GenerationJob.checkpointJson` so downstream retries never repeat paid calls.
 */
export async function completeJobStageWithCheckpoint(params: {
  jobId: string;
  stageNumber: Exclude<GenerationStageNumber, 9>;
  checkpointData?: Record<string, unknown>;
  providerUsed?: string | null;
  usage?: RecordProviderUsageInput;
  db?: PrismaClient;
  now?: Date;
}): Promise<GenerationJobView> {
  const db = params.db ?? getDbClient();
  const now = params.now ?? new Date();
  const stageMeta = getStageMeta(params.stageNumber);

  return withDbTransaction(
    async (tx) => {
      const jobRow = await tx.generationJob.findUnique({
        where: { id: params.jobId },
        include: JOB_INCLUDE_STAGES,
      });
      if (!jobRow) {
        throw new NotFoundError("Generation job not found.");
      }
      if (jobRow.status === "CANCELED" || jobRow.status === "COMPLETED") {
        throw new ConflictError(
          `Cannot complete stage ${params.stageNumber} on a ${jobRow.status} job.`
        );
      }

      const stageRow = jobRow.stages.find(
        (s) => s.stageNumber === params.stageNumber
      );
      if (!stageRow) {
        throw new NotFoundError(
          `Stage ${params.stageNumber} missing for job ${params.jobId}.`
        );
      }

      // Idempotent no-op if already COMPLETED (prevents duplicate ledger charges)
      if (stageRow.status === "COMPLETED") {
        return formatJobView(jobRow);
      }

      const durationMs = stageRow.startedAt
        ? Math.max(0, now.getTime() - stageRow.startedAt.getTime())
        : 0;

      await tx.generationJobStage.update({
        where: {
          jobId_stageNumber: {
            jobId: params.jobId,
            stageNumber: params.stageNumber,
          },
        },
        data: {
          status: "COMPLETED",
          providerUsed: params.providerUsed ?? stageRow.providerUsed,
          durationMs,
          errorDetail: null,
          startedAt: stageRow.startedAt ?? now,
          completedAt: now,
          ...(stageRow.attemptCount === 0 ? { attemptCount: 1 } : {}),
        },
      });

      const costIncrement = params.usage
        ? new Prisma.Decimal(params.usage.costUsd ?? 0)
        : new Prisma.Decimal(0);

      if (params.usage) {
        await tx.providerUsageLedger.create({
          data: {
            jobId: params.jobId,
            engineType: params.usage.engineType,
            providerName: params.usage.providerName,
            isBackupFailover: params.usage.isBackupFailover ?? false,
            unitsConsumed: params.usage.unitsConsumed ?? null,
            costUsd: costIncrement,
            httpStatus: params.usage.httpStatus ?? null,
            succeeded: params.usage.succeeded,
          },
        });
      }

      const checkpoint = normalizeCheckpointJson(jobRow.checkpointJson);
      if (params.checkpointData) {
        checkpoint.stages[stageMeta.code] = {
          ...(checkpoint.stages[stageMeta.code] ?? {}),
          ...params.checkpointData,
        };
      }
      checkpoint.lastCompletedStage = Math.max(
        checkpoint.lastCompletedStage ?? 0,
        params.stageNumber
      ) as GenerationStageNumber;

      const nextStageNumber = Math.min(9, params.stageNumber + 1);
      const updatedJob = await tx.generationJob.update({
        where: { id: params.jobId },
        data: {
          currentStage: nextStageNumber,
          checkpointJson: checkpoint as unknown as Prisma.InputJsonValue,
          ...(costIncrement.gt(0)
            ? { totalCostUsd: { increment: costIncrement } }
            : {}),
        },
        include: JOB_INCLUDE_STAGES,
      });

      return formatJobView(updatedJob);
    },
    {},
    db
  );
}

/**
 * Finalizes Stage 9 (`COMPLETED`) and marks the whole `GenerationJob`
 * `COMPLETED`. Consumes one monthly generation credit ONLY here upon verified
 * completion for registered users (§9.3: failed/canceled jobs consume 0 quota).
 */
export async function completeGenerationJob(params: {
  jobId: string;
  finalCheckpointData?: Record<string, unknown>;
  db?: PrismaClient;
  now?: Date;
  monthlyLimitOverride?: number;
}): Promise<{ job: GenerationJobView; transitionedNow: boolean }> {
  const db = params.db ?? getDbClient();
  const now = params.now ?? new Date();

  const outcome = await withDbTransaction(
    async (tx) => {
      const jobRow = await tx.generationJob.findUnique({
        where: { id: params.jobId },
        include: JOB_INCLUDE_STAGES,
      });
      if (!jobRow) {
        throw new NotFoundError("Generation job not found.");
      }
      if (jobRow.status === "COMPLETED") {
        return { job: formatJobView(jobRow), transitionedNow: false };
      }
      if (jobRow.status === "CANCELED") {
        throw new ConflictError("Cannot complete a CANCELED generation job.");
      }

      const incompleteUpstream = jobRow.stages.find(
        (s) => s.stageNumber < 9 && s.status !== "COMPLETED"
      );
      if (incompleteUpstream) {
        throw new ValidationError(
          `Cannot mark job COMPLETED while stage ${incompleteUpstream.stageNumber} (${incompleteUpstream.stageCode}) is ${incompleteUpstream.status}.`
        );
      }

      await tx.generationJobStage.update({
        where: {
          jobId_stageNumber: { jobId: params.jobId, stageNumber: 9 },
        },
        data: {
          status: "COMPLETED",
          attemptCount: 1,
          durationMs: 0,
          errorDetail: null,
          startedAt: now,
          completedAt: now,
        },
      });

      const checkpoint = normalizeCheckpointJson(jobRow.checkpointJson);
      if (params.finalCheckpointData) {
        checkpoint.stages.COMPLETED = {
          ...(checkpoint.stages.COMPLETED ?? {}),
          ...params.finalCheckpointData,
        };
      }
      checkpoint.lastCompletedStage = 9;

      const updatedJob = await tx.generationJob.update({
        where: { id: params.jobId },
        data: {
          status: "COMPLETED",
          currentStage: 9,
          isRetryEligible: false,
          errorCode: null,
          userFacingError: null,
          completedAt: now,
          checkpointJson: checkpoint as unknown as Prisma.InputJsonValue,
        },
        include: JOB_INCLUDE_STAGES,
      });

      if (jobRow.userId) {
        await consumeMonthlyGenerationQuota(jobRow.userId, tx, {
          now,
          limitOverride: params.monthlyLimitOverride,
        });
      }

      return { job: formatJobView(updatedJob), transitionedNow: true };
    },
    {},
    db
  );

  return outcome;
}

/**
 * Records a stage failure, preserves all previously completed stages &
 * `checkpointJson` artifacts, and computes `isRetryEligible` strictly from
 * Master Plan §4.2 & §15.2 rules (`401/402/403/400/422` are NEVER retryable;
 * transient `408/429/5xx/network` failures are retryable while `retryCount < 3`).
 * Never consumes user monthly generation quota.
 */
export async function failJobStage(params: {
  jobId: string;
  stageNumber: GenerationStageNumber;
  errorCode: string;
  userFacingError: string;
  errorDetail?: string | null;
  httpStatus?: number | null;
  forceNonRetryable?: boolean;
  providerUsed?: string | null;
  usage?: RecordProviderUsageInput;
  db?: PrismaClient;
  now?: Date;
}): Promise<GenerationJobView> {
  const db = params.db ?? getDbClient();
  const now = params.now ?? new Date();

  const transientEligible =
    !params.forceNonRetryable &&
    isEligibleTransientProviderFailure(params.httpStatus);

  return withDbTransaction(
    async (tx) => {
      const jobRow = await tx.generationJob.findUnique({
        where: { id: params.jobId },
        include: JOB_INCLUDE_STAGES,
      });
      if (!jobRow) {
        throw new NotFoundError("Generation job not found.");
      }
      if (jobRow.status === "COMPLETED" || jobRow.status === "CANCELED") {
        throw new ConflictError(
          `Cannot fail stage ${params.stageNumber} on a ${jobRow.status} job.`
        );
      }

      const stageRow = jobRow.stages.find(
        (s) => s.stageNumber === params.stageNumber
      );
      if (!stageRow) {
        throw new NotFoundError(
          `Stage ${params.stageNumber} missing for job ${params.jobId}.`
        );
      }

      const durationMs = stageRow.startedAt
        ? Math.max(0, now.getTime() - stageRow.startedAt.getTime())
        : 0;

      await tx.generationJobStage.update({
        where: {
          jobId_stageNumber: {
            jobId: params.jobId,
            stageNumber: params.stageNumber,
          },
        },
        data: {
          status: "FAILED",
          providerUsed: params.providerUsed ?? stageRow.providerUsed,
          durationMs,
          errorDetail: params.errorDetail ?? params.userFacingError,
          completedAt: now,
          ...(stageRow.attemptCount === 0 ? { attemptCount: 1 } : {}),
        },
      });

      const costIncrement = params.usage
        ? new Prisma.Decimal(params.usage.costUsd ?? 0)
        : new Prisma.Decimal(0);

      if (params.usage) {
        await tx.providerUsageLedger.create({
          data: {
            jobId: params.jobId,
            engineType: params.usage.engineType,
            providerName: params.usage.providerName,
            isBackupFailover: params.usage.isBackupFailover ?? false,
            unitsConsumed: params.usage.unitsConsumed ?? null,
            costUsd: costIncrement,
            httpStatus: params.usage.httpStatus ?? params.httpStatus ?? null,
            succeeded: false,
          },
        });
      }

      const isRetryEligible =
        transientEligible &&
        jobRow.retryCount < JOB_ENGINE_CONSTANTS.MAX_JOB_RETRIES;

      const updatedJob = await tx.generationJob.update({
        where: { id: params.jobId },
        data: {
          status: "FAILED",
          currentStage: params.stageNumber,
          isRetryEligible,
          errorCode: params.errorCode,
          userFacingError: params.userFacingError,
          ...(costIncrement.gt(0)
            ? { totalCostUsd: { increment: costIncrement } }
            : {}),
        },
        include: JOB_INCLUDE_STAGES,
      });

      return formatJobView(updatedJob);
    },
    {},
    db
  );
}

/**
 * Prepares an eligible failed job for retry (§13.1, §14, §15.2):
 * - Rejects non-`FAILED`, non-`isRetryEligible`, or exhausted (`retryCount >= 3`) jobs.
 * - Preserves EVERY `COMPLETED` stage (`1..resumeFromStage - 1`) and all
 *   `checkpointJson` artifacts untouched so paid AI stages never execute twice.
 * - Resets only the first incomplete/failed stage and subsequent non-completed
 *   stages back to `PENDING`, increments `retryCount` atomically, and returns
 *   `resumeFromStage`.
 */
export async function prepareEligibleJobRetry(params: {
  jobId: string;
  db?: PrismaClient;
}): Promise<{
  job: GenerationJobView;
  resumeFromStage: GenerationStageNumber;
}> {
  const db = params.db ?? getDbClient();

  return withDbTransaction(
    async (tx) => {
      const jobRow = await tx.generationJob.findUnique({
        where: { id: params.jobId },
        include: JOB_INCLUDE_STAGES,
      });
      if (!jobRow) {
        throw new NotFoundError("Generation job not found.");
      }

      if (jobRow.status !== "FAILED") {
        throw new ConflictError(
          `Only FAILED generation jobs can be retried (current status: ${jobRow.status}).`
        );
      }

      if (
        !jobRow.isRetryEligible ||
        jobRow.retryCount >= JOB_ENGINE_CONSTANTS.MAX_JOB_RETRIES
      ) {
        throw new ForbiddenError(
          "This generation failure is not eligible for retry."
        );
      }

      const orderedStages = [...jobRow.stages].sort(
        (a, b) => a.stageNumber - b.stageNumber
      );
      const firstIncomplete = orderedStages.find(
        (s) => s.status !== "COMPLETED"
      );
      if (!firstIncomplete) {
        throw new ConflictError("All stages on this job are already completed.");
      }

      const resumeFromStage =
        firstIncomplete.stageNumber as GenerationStageNumber;

      // Reset ONLY non-completed stages >= resumeFromStage; COMPLETED stages stay COMPLETED.
      await tx.generationJobStage.updateMany({
        where: {
          jobId: params.jobId,
          stageNumber: { gte: resumeFromStage },
          status: { not: "COMPLETED" },
        },
        data: {
          status: "PENDING",
          errorDetail: null,
          startedAt: null,
          completedAt: null,
          durationMs: null,
        },
      });

      const updatedJob = await tx.generationJob.update({
        where: { id: params.jobId },
        data: {
          status: "PENDING",
          currentStage: resumeFromStage,
          isRetryEligible: false,
          retryCount: { increment: 1 },
          errorCode: null,
          userFacingError: null,
        },
        include: JOB_INCLUDE_STAGES,
      });

      return {
        job: formatJobView(updatedJob),
        resumeFromStage,
      };
    },
    {},
    db
  );
}

/**
 * Cancels a `PENDING` or `IN_PROGRESS` job (§16.5). Completed stages &
 * checkpoints remain recorded, and no monthly quota credit is consumed.
 */
export async function cancelGenerationJob(params: {
  jobId: string;
  db?: PrismaClient;
  now?: Date;
}): Promise<GenerationJobView> {
  const db = params.db ?? getDbClient();
  const now = params.now ?? new Date();

  return withDbTransaction(
    async (tx) => {
      const jobRow = await tx.generationJob.findUnique({
        where: { id: params.jobId },
        include: JOB_INCLUDE_STAGES,
      });
      if (!jobRow) {
        throw new NotFoundError("Generation job not found.");
      }
      if (jobRow.status === "COMPLETED") {
        throw new ConflictError("Completed generation jobs cannot be canceled.");
      }
      if (jobRow.status === "CANCELED") {
        return formatJobView(jobRow);
      }

      const updatedJob = await tx.generationJob.update({
        where: { id: params.jobId },
        data: {
          status: "CANCELED",
          isRetryEligible: false,
          completedAt: now,
        },
        include: JOB_INCLUDE_STAGES,
      });

      return formatJobView(updatedJob);
    },
    {},
    db
  );
}
