import { describe, expect, it, vi } from "vitest";
import { resetServerEnvCacheForTests } from "@/server/config/env";
import { checkDatabaseHealth } from "@/server/db/client";
import { getEffectiveSystemSettings } from "@/server/repositories/system-settings.repo";
import { seedDatabase } from "../../prisma/seed";

describe("Database Health & Repository Foundation", () => {
  it("reports healthy status when SELECT 1 succeeds", async () => {
    const mockClient = {
      $queryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
    };

    const health = await checkDatabaseHealth(mockClient as never);
    expect(health.status).toBe("healthy");
    expect(health.latencyMs).toBeGreaterThanOrEqual(0);
    expect(health.error).toBeUndefined();
  });

  it("sanitizes database connection errors without exposing DATABASE_URL or passwords", async () => {
    const errWithSecret = Object.assign(
      new Error(
        "Can't reach postgresql://kami_user:SUPER_SECRET_PASS@localhost:5432/kami_studio"
      ),
      { code: "P1001" }
    );
    const mockClient = {
      $queryRaw: vi.fn().mockRejectedValue(errWithSecret),
    };

    const health = await checkDatabaseHealth(mockClient as never);
    expect(health.status).toBe("unreachable");
    expect(health.error).toBe("Database probe failed (P1001)");
    expect(health.error).not.toContain("SUPER_SECRET_PASS");
    expect(health.error).not.toContain("postgresql://");
  });

  it("reports misconfigured status instead of a fake DB error when env validation fails", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SERVER_ENCRYPTION_KEY", undefined);
    vi.stubEnv(
      "DATABASE_URL",
      "postgresql://kami_user:change_me_local_only@localhost:5432/kami_studio?schema=public"
    );
    resetServerEnvCacheForTests();

    // No client injected: construction path hits getServerEnv() and must throw EnvConfigurationError.
    const health = await checkDatabaseHealth();
    expect(health.status).toBe("misconfigured");
    expect(health.error).toContain("SERVER_ENCRYPTION_KEY");
    expect(health.error).not.toContain("Database probe failed");
    expect(health.error).not.toContain("postgresql://");

    vi.unstubAllEnvs();
    resetServerEnvCacheForTests();
  });

  it("falls back to Master Plan defaults when system_settings table is empty and applies stored overrides", async () => {
    const emptyClient = {
      systemSetting: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const defaults = await getEffectiveSystemSettings(emptyClient as never);
    expect(defaults).toEqual({
      guestDemoLimit: 1,
      freeMonthlyGenerationLimit: 5,
      freeMaxSavedProjects: 5,
      maintenanceMode: false,
    });

    const overrideClient = {
      systemSetting: {
        findMany: vi.fn().mockResolvedValue([
          { key: "free_user_generations_per_month", valueJson: 10 },
          { key: "maintenance_mode", valueJson: true },
        ]),
      },
    };
    const overridden = await getEffectiveSystemSettings(
      overrideClient as never
    );
    expect(overridden.freeMonthlyGenerationLimit).toBe(10);
    expect(overridden.freeMaxSavedProjects).toBe(5);
    expect(overridden.maintenanceMode).toBe(true);
  });

  it("executes seedDatabase idempotently using non-destructive upserts", async () => {
    const settingUpsert = vi.fn().mockResolvedValue({});
    const providerUpsert = vi.fn().mockResolvedValue({});
    const mockPrisma = {
      systemSetting: { upsert: settingUpsert },
      aiProviderConfig: { upsert: providerUpsert },
    };

    const first = await seedDatabase(mockPrisma as never);
    const second = await seedDatabase(mockPrisma as never);

    expect(first).toEqual({ settingsCount: 4, providersCount: 3 });
    expect(second).toEqual({ settingsCount: 4, providersCount: 3 });
    expect(settingUpsert).toHaveBeenCalledTimes(8);
    expect(providerUpsert).toHaveBeenCalledTimes(6);
  });
});
