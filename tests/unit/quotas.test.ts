import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SYSTEM_LIMITS,
  STORAGE_FULL_MESSAGE,
  SYSTEM_SETTING_KEYS,
} from "@/server/config/constants";
import { QuotaExceededError, StorageFullError } from "@/server/http/errors";
import {
  assertGenerationQuotaAvailable,
  assertProjectStorageSlotInTx,
  consumeMonthlyGenerationQuota,
  formatUtcYearMonth,
  getUserQuotaSnapshot,
} from "@/server/quotas/quota-service";

function makeQuotaMockDb(options: {
  monthlyUsed?: number | null;
  projectsCount?: number;
  monthlyLimit?: number;
  maxProjects?: number;
  updateManyCount?: number;
} = {}) {
  const settings = [];
  if (options.monthlyLimit !== undefined) {
    settings.push({
      key: SYSTEM_SETTING_KEYS.FREE_MONTHLY_LIMIT,
      valueJson: options.monthlyLimit,
    });
  }
  if (options.maxProjects !== undefined) {
    settings.push({
      key: SYSTEM_SETTING_KEYS.FREE_MAX_PROJECTS,
      valueJson: options.maxProjects,
    });
  }

  return {
    $executeRaw: vi.fn().mockResolvedValue(1),
    systemSetting: {
      findMany: vi.fn().mockResolvedValue(settings),
    },
    monthlyUsageQuota: {
      findUnique: vi.fn().mockResolvedValue(
        options.monthlyUsed == null
          ? null
          : { successfulGenerations: options.monthlyUsed }
      ),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      updateMany: vi
        .fn()
        .mockResolvedValue({ count: options.updateManyCount ?? 1 }),
    },
    project: {
      count: vi.fn().mockResolvedValue(options.projectsCount ?? 0),
    },
  };
}

describe("Quota & Storage Guard Service (Unit)", () => {
  it("formats UTC year-month consistently as YYYY-MM", () => {
    expect(formatUtcYearMonth(new Date("2026-12-16T23:59:59Z"))).toBe("2026-12");
    expect(formatUtcYearMonth(new Date("2027-01-01T00:00:00Z"))).toBe("2027-01");
  });

  it("computes quota & storage snapshot using defaults when no row exists", async () => {
    const db = makeQuotaMockDb({ monthlyUsed: null, projectsCount: 2 });
    const snap = await getUserQuotaSnapshot(
      "u-1",
      db as never,
      new Date("2026-12-16T12:00:00Z")
    );

    expect(snap).toEqual({
      yearMonth: "2026-12",
      monthlyLimit: DEFAULT_SYSTEM_LIMITS.FREE_USER_GENERATIONS_PER_MONTH,
      monthlyUsed: 0,
      monthlyRemaining: 5,
      maxSavedProjects: DEFAULT_SYSTEM_LIMITS.FREE_USER_MAX_SAVED_PROJECTS,
      savedProjectsCount: 2,
      savedProjectsRemaining: 3,
    });
  });

  it("passes preflight check without mutating counters when under both limits", async () => {
    const db = makeQuotaMockDb({ monthlyUsed: 4, projectsCount: 4 });
    const snap = await assertGenerationQuotaAvailable(
      "u-1",
      db as never,
      new Date("2026-12-16T12:00:00Z")
    );
    expect(snap.monthlyRemaining).toBe(1);
    expect(snap.savedProjectsRemaining).toBe(1);
    expect(db.monthlyUsageQuota.createMany).not.toHaveBeenCalled();
    expect(db.monthlyUsageQuota.updateMany).not.toHaveBeenCalled();
  });

  it("fails preflight with exact §10.3 STORAGE_FULL message when saved projects == max", async () => {
    const db = makeQuotaMockDb({ monthlyUsed: 1, projectsCount: 5 });
    await expect(
      assertGenerationQuotaAvailable("u-1", db as never)
    ).rejects.toThrowError(
      expect.objectContaining({
        code: "STORAGE_FULL",
        statusCode: 409,
        message: STORAGE_FULL_MESSAGE,
      })
    );
  });

  it("fails preflight with QUOTA_EXCEEDED (429) when monthly generations == limit", async () => {
    const db = makeQuotaMockDb({ monthlyUsed: 5, projectsCount: 2 });
    await expect(
      assertGenerationQuotaAvailable("u-1", db as never)
    ).rejects.toBeInstanceOf(QuotaExceededError);
  });

  it("atomically consumes one monthly credit via createMany(skipDuplicates) + conditional updateMany", async () => {
    const db = makeQuotaMockDb({ monthlyUsed: 3, updateManyCount: 1 });

    const res = await consumeMonthlyGenerationQuota("u-1", db as never, {
      now: new Date("2026-12-16T12:00:00Z"),
    });

    expect(res).toEqual({
      yearMonth: "2026-12",
      used: 3,
      limit: 5,
      remaining: 2,
    });
    expect(db.monthlyUsageQuota.createMany).toHaveBeenCalledWith({
      data: [{ userId: "u-1", yearMonth: "2026-12", successfulGenerations: 0 }],
      skipDuplicates: true,
    });
    expect(db.monthlyUsageQuota.updateMany).toHaveBeenCalledWith({
      where: {
        userId: "u-1",
        yearMonth: "2026-12",
        successfulGenerations: { lt: 5 },
      },
      data: { successfulGenerations: { increment: 1 } },
    });
  });

  it("throws QuotaExceededError when conditional updateMany matches 0 rows", async () => {
    const db = makeQuotaMockDb({ monthlyUsed: 5, updateManyCount: 0 });
    await expect(
      consumeMonthlyGenerationQuota("u-1", db as never)
    ).rejects.toBeInstanceOf(QuotaExceededError);
  });

  it("acquires pg_advisory_xact_lock and enforces StorageFullError inside tx", async () => {
    const okTx = makeQuotaMockDb({ projectsCount: 4 });
    await expect(
      assertProjectStorageSlotInTx(okTx as never, "u-1")
    ).resolves.toEqual({ savedProjectsCount: 4, maxSavedProjects: 5 });
    expect(okTx.$executeRaw).toHaveBeenCalledTimes(1);

    const fullTx = makeQuotaMockDb({ projectsCount: 5 });
    await expect(
      assertProjectStorageSlotInTx(fullTx as never, "u-1")
    ).rejects.toBeInstanceOf(StorageFullError);
  });
});
