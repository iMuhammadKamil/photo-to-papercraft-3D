import "server-only";
import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { getServerEnv, type ServerEnv } from "@/server/config/env";
import { getDbClient } from "@/server/db/client";
import {
  ServiceUnavailableError,
  UnauthorizedError,
} from "@/server/http/errors";
import type {
  EnqueueGenerationJobPayload,
  JobQueuePort,
} from "@/server/jobs/contracts";
import { cancelGenerationJob } from "@/server/jobs/job-service";
import {
  runGenerationPipeline,
  type StageExecutorMap,
  type TerminalJobHook,
} from "@/server/jobs/pipeline-runner";

export const WORKER_AUTH_CONSTANTS = {
  TIMESTAMP_HEADER: "x-kami-worker-timestamp",
  SIGNATURE_HEADER: "x-kami-worker-signature",
  MAX_CLOCK_SKEW_MS: 5 * 60 * 1000, // 5 minutes anti-replay window
} as const;

export function signWorkerPayload(
  rawBody: string,
  timestampMs: number | string,
  sharedSecret: string
): string {
  return crypto
    .createHmac("sha256", sharedSecret)
    .update(`${timestampMs}.${rawBody}`, "utf8")
    .digest("hex");
}

/**
 * Verifies the HMAC-SHA256 signature and 5-minute anti-replay timestamp on
 * incoming worker requests using constant-time `crypto.timingSafeEqual`.
 */
export function verifyWorkerRequestSignature(params: {
  rawBody: string;
  timestampHeader: string | null | undefined;
  signatureHeader: string | null | undefined;
  sharedSecret: string | undefined;
  nowMs?: number;
}): void {
  if (!params.sharedSecret || params.sharedSecret.length < 16) {
    throw new ServiceUnavailableError(
      "Worker shared secret is not configured on this server.",
      false
    );
  }

  if (!params.timestampHeader || !params.signatureHeader) {
    throw new UnauthorizedError("Missing worker authentication headers.");
  }

  const ts = Number(params.timestampHeader);
  const nowMs = params.nowMs ?? Date.now();
  if (
    !Number.isFinite(ts) ||
    Math.abs(nowMs - ts) > WORKER_AUTH_CONSTANTS.MAX_CLOCK_SKEW_MS
  ) {
    throw new UnauthorizedError(
      "Worker request timestamp is invalid or expired."
    );
  }

  const expectedHex = signWorkerPayload(
    params.rawBody,
    params.timestampHeader.trim(),
    params.sharedSecret
  );
  const actualHex = params.signatureHeader.trim().toLowerCase();

  const expectedBuf = Buffer.from(expectedHex, "utf8");
  const actualBuf = Buffer.from(actualHex, "utf8");
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    throw new UnauthorizedError("Invalid worker signature.");
  }
}

export class RemoteWorkerQueueAdapter implements JobQueuePort {
  private readonly workerBaseUrl: string;
  private readonly sharedSecret: string;
  private readonly fetchImpl: typeof fetch;
  private readonly db: PrismaClient;

  constructor(options: {
    workerBaseUrl: string;
    sharedSecret: string;
    fetchImpl?: typeof fetch;
    db?: PrismaClient;
  }) {
    this.workerBaseUrl = options.workerBaseUrl.replace(/\/+$/, "");
    this.sharedSecret = options.sharedSecret;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.db = options.db ?? getDbClient();
  }

  async enqueueGeneration(payload: EnqueueGenerationJobPayload): Promise<void> {
    const rawBody = JSON.stringify(payload);
    const timestamp = String(Date.now());
    const signature = signWorkerPayload(rawBody, timestamp, this.sharedSecret);

    const resp = await this.fetchImpl(`${this.workerBaseUrl}/execute`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [WORKER_AUTH_CONSTANTS.TIMESTAMP_HEADER]: timestamp,
        [WORKER_AUTH_CONSTANTS.SIGNATURE_HEADER]: signature,
      },
      body: rawBody,
    });

    if (!resp.ok) {
      throw new ServiceUnavailableError(
        `Background worker dispatch failed with HTTP ${resp.status}.`,
        resp.status >= 500 || resp.status === 429
      );
    }
  }

  async cancelGeneration(jobId: string): Promise<boolean> {
    const canceled = await cancelGenerationJob({ jobId, db: this.db });
    const rawBody = JSON.stringify({ action: "cancel", jobId });
    const timestamp = String(Date.now());
    const signature = signWorkerPayload(rawBody, timestamp, this.sharedSecret);

    // Best-effort remote worker notification after authoritative DB cancel
    await this.fetchImpl(`${this.workerBaseUrl}/cancel`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [WORKER_AUTH_CONSTANTS.TIMESTAMP_HEADER]: timestamp,
        [WORKER_AUTH_CONSTANTS.SIGNATURE_HEADER]: signature,
      },
      body: rawBody,
    }).catch(() => undefined);

    return canceled.status === "CANCELED";
  }
}

export class LocalInProcessQueueAdapter implements JobQueuePort {
  private readonly db: PrismaClient;
  private readonly executors?: StageExecutorMap;
  private readonly onTerminal?: TerminalJobHook;
  private readonly awaitExecution: boolean;

  constructor(options: {
    db?: PrismaClient;
    executors?: StageExecutorMap;
    onTerminal?: TerminalJobHook;
    awaitExecution?: boolean;
  } = {}) {
    if (process.env.NODE_ENV === "production") {
      throw new ServiceUnavailableError(
        "In-process background job fallback is forbidden in production.",
        false
      );
    }
    this.db = options.db ?? getDbClient();
    this.executors = options.executors;
    this.onTerminal = options.onTerminal;
    this.awaitExecution = options.awaitExecution ?? false;
  }

  async enqueueGeneration(payload: EnqueueGenerationJobPayload): Promise<void> {
    const run = () =>
      runGenerationPipeline({
        jobId: payload.jobId,
        resumeFromStage: payload.resumeFromStage,
        executors: this.executors,
        onTerminal: this.onTerminal,
        db: this.db,
      });

    if (this.awaitExecution) {
      await run();
      return;
    }

    // Non-blocking background execution in local dev so HTTP 202 returns immediately
    queueMicrotask(() => {
      void run().catch(() => undefined);
    });
  }

  async cancelGeneration(jobId: string): Promise<boolean> {
    const job = await cancelGenerationJob({ jobId, db: this.db });
    return job.status === "CANCELED";
  }
}

/**
 * Resolves the background job queue adapter:
 * - Uses `RemoteWorkerQueueAdapter` whenever `WORKER_BASE_URL` and
 *   `WORKER_SHARED_SECRET` are configured.
 * - Fails closed with `503` if only one of the two worker env vars is set, or
 *   if `NODE_ENV === "production"` without a configured Railway/remote worker.
 * - Falls back cleanly to `LocalInProcessQueueAdapter` in local dev/test.
 */
export function createJobQueueDispatcher(
  env: ServerEnv = getServerEnv(),
  options: {
    fetchImpl?: typeof fetch;
    db?: PrismaClient;
    executors?: StageExecutorMap;
    onTerminal?: TerminalJobHook;
    awaitLocalExecution?: boolean;
  } = {}
): JobQueuePort {
  const hasUrl = Boolean(env.WORKER_BASE_URL);
  const hasSecret = Boolean(env.WORKER_SHARED_SECRET);

  if (hasUrl !== hasSecret) {
    throw new ServiceUnavailableError(
      "Background worker configuration is incomplete (both WORKER_BASE_URL and WORKER_SHARED_SECRET are required).",
      false
    );
  }

  if (env.WORKER_BASE_URL && env.WORKER_SHARED_SECRET) {
    return new RemoteWorkerQueueAdapter({
      workerBaseUrl: env.WORKER_BASE_URL,
      sharedSecret: env.WORKER_SHARED_SECRET,
      fetchImpl: options.fetchImpl,
      db: options.db,
    });
  }

  if (env.NODE_ENV === "production") {
    throw new ServiceUnavailableError(
      "A dedicated background worker (WORKER_BASE_URL + WORKER_SHARED_SECRET) is required in production.",
      false
    );
  }

  return new LocalInProcessQueueAdapter({
    db: options.db,
    executors: options.executors,
    onTerminal: options.onTerminal,
    awaitExecution: options.awaitLocalExecution,
  });
}
