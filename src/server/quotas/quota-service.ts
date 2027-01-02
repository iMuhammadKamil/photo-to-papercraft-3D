import "server-only";
import type { PrismaClient } from "@prisma/client";
import { getDbClient } from "@/server/db/client";
import {
  withDbTransaction,
  type DbTransactionClient,
} from "@/server/db/transactions";
import { QuotaExceededError, StorageFullError } from "@/server/http/errors";
import { getEffectiveSystemSettings } from "@/server/repositories/system-settings.repo";

type QuotaReadDb = Pick<
  PrismaClient,
  "monthlyUsageQuota" | "project" | "systemSetting"
>;
type MonthlyConsumeDb = Pick<
  PrismaClient,
  "monthlyUsageQuota" | "systemSetting"
>;

export interface UserQuotaSnapshot {
  yearMonth: string;
  monthlyLimit: number;
  monthlyUsed: number;
  monthlyRemaining: number;
  maxSavedProjects: number;
  savedProjectsCount: number;
  savedProjectsRemaining: number;
}

export function formatUtcYearMonth(date: Date = new Date()): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

export async function getUserQuotaSnapshot(
  userId: string,
  db: QuotaReadDb = getDbClient(),
  now: Date = new Date()
): Promise<UserQuotaSnapshot> {
  const yearMonth = formatUtcYearMonth(now);
  const [{ freeMonthlyGenerationLimit, freeMaxSavedProjects }, quotaRow, savedProjectsCount] =
    await Promise.all([
      getEffectiveSystemSettings(db),
      db.monthlyUsageQuota.findUnique({
        where: { userId_yearMonth: { userId, yearMonth } },
        select: { successfulGenerations: true },
      }),
      db.project.count({ where: { userId } }),
    ]);

  const monthlyUsed = quotaRow?.successfulGenerations ?? 0;
  return {
    yearMonth,
    monthlyLimit: freeMonthlyGenerationLimit,
    monthlyUsed,
    monthlyRemaining: Math.max(0, freeMonthlyGenerationLimit - monthlyUsed),
    maxSavedProjects: freeMaxSavedProjects,
    savedProjectsCount,
    savedProjectsRemaining: Math.max(0, freeMaxSavedProjects - savedProjectsCount),
  };
}

/**
 * Read-only preflight check before starting a new generation job for a
 * registered user (Master Plan §9.3 & §10.3). Storage is checked first so a
 * full 5/5 project library surfaces the exact §10.3 STORAGE_FULL message.
 */
export async function assertGenerationQuotaAvailable(
  userId: string,
  db: QuotaReadDb = getDbClient(),
  now: Date = new Date()
): Promise<UserQuotaSnapshot> {
  const snapshot = await getUserQuotaSnapshot(userId, db, now);
  if (snapshot.savedProjectsCount >= snapshot.maxSavedProjects) {
    throw new StorageFullError();
  }
  if (snapshot.monthlyUsed >= snapshot.monthlyLimit) {
    throw new QuotaExceededError(
      `You have reached your monthly limit of ${snapshot.monthlyLimit} successful 3D model generations.`
    );
  }
  return snapshot;
}

/**
 * Atomically consumes one monthly generation credit (Master Plan §9.3).
 * Uses `createMany({ skipDuplicates: true })` (`ON CONFLICT DO NOTHING`)
 * followed by a conditional `updateMany` (`successfulGenerations < limit`),
 * guaranteeing zero over-consumption and zero unique-constraint error noise.
 */
export async function consumeMonthlyGenerationQuota(
  userId: string,
  db: MonthlyConsumeDb = getDbClient(),
  options: { now?: Date; limitOverride?: number } = {}
): Promise<{ yearMonth: string; used: number; limit: number; remaining: number }> {
  const yearMonth = formatUtcYearMonth(options.now);
  const limit =
    options.limitOverride ??
    (await getEffectiveSystemSettings(db)).freeMonthlyGenerationLimit;

  if (limit <= 0) {
    throw new QuotaExceededError(
      "You have reached your monthly generation limit."
    );
  }

  await db.monthlyUsageQuota.createMany({
    data: [{ userId, yearMonth, successfulGenerations: 0 }],
    skipDuplicates: true,
  });

  const updated = await db.monthlyUsageQuota.updateMany({
    where: {
      userId,
      yearMonth,
      successfulGenerations: { lt: limit },
    },
    data: { successfulGenerations: { increment: 1 } },
  });

  if (updated.count !== 1) {
    throw new QuotaExceededError(
      `You have reached your monthly limit of ${limit} successful 3D model generations.`
    );
  }

  const row = await db.monthlyUsageQuota.findUnique({
    where: { userId_yearMonth: { userId, yearMonth } },
    select: { successfulGenerations: true },
  });
  const used = row?.successfulGenerations ?? limit;

  return {
    yearMonth,
    used,
    limit,
    remaining: Math.max(0, limit - used),
  };
}

/**
 * Reserves one monthly generation slot atomically at job start so parallel
 * requests cannot exceed the monthly limit. Call `refundMonthlyGenerationQuota`
 * if the job fails or is canceled before completion.
 */
export async function reserveMonthlyGenerationQuota(
  userId: string,
  db: MonthlyConsumeDb = getDbClient(),
  options: { now?: Date; limitOverride?: number } = {}
): Promise<{ yearMonth: string; used: number; limit: number; remaining: number }> {
  return consumeMonthlyGenerationQuota(userId, db, options);
}

/**
 * Refunds a previously reserved monthly generation slot when a job fails or
 * is canceled before completing. Never decrements below zero.
 */
export async function refundMonthlyGenerationQuota(
  userId: string,
  yearMonth: string = formatUtcYearMonth(),
  db: Pick<PrismaClient, "monthlyUsageQuota"> = getDbClient()
): Promise<boolean> {
  const updated = await db.monthlyUsageQuota.updateMany({
    where: {
      userId,
      yearMonth,
      successfulGenerations: { gt: 0 },
    },
    data: { successfulGenerations: { decrement: 1 } },
  });
  return updated.count === 1;
}

/**
 * Acquires a per-user PostgreSQL transaction advisory lock and verifies the
 * caller still has an open saved-project slot (`Project.count < max`).
 * Prevents concurrent auto-saves from exceeding the 5-project storage limit
 * without ever auto-deleting or overwriting existing projects (§10.3).
 */
export async function assertProjectStorageSlotInTx(
  tx: Pick<DbTransactionClient, "$executeRaw" | "project" | "systemSetting">,
  userId: string,
  maxProjectsOverride?: number
): Promise<{ savedProjectsCount: number; maxSavedProjects: number }> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('kami_project_slot'), hashtext(${userId}))`;

  const maxSavedProjects =
    maxProjectsOverride ??
    (await getEffectiveSystemSettings(tx)).freeMaxSavedProjects;

  const savedProjectsCount = await tx.project.count({ where: { userId } });
  if (savedProjectsCount >= maxSavedProjects) {
    throw new StorageFullError();
  }

  return { savedProjectsCount, maxSavedProjects };
}

/**
 * Wraps a project-creation callback inside a transaction guarded by
 * `assertProjectStorageSlotInTx`.
 */
export async function withProjectStorageSlot<T>(
  userId: string,
  fn: (tx: DbTransactionClient) => Promise<T>,
  options: { client?: PrismaClient; maxProjectsOverride?: number } = {}
): Promise<T> {
  return withDbTransaction(
    async (tx) => {
      await assertProjectStorageSlotInTx(tx, userId, options.maxProjectsOverride);
      return fn(tx);
    },
    {},
    options.client
  );
}
