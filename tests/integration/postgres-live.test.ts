import { loadEnvConfig } from "@next/env";
import { afterAll, describe, expect, it } from "vitest";
import { checkDatabaseHealth, getDbClient } from "@/server/db/client";
import { getEffectiveSystemSettings } from "@/server/repositories/system-settings.repo";

loadEnvConfig(process.cwd());

describe("Live PostgreSQL 16 Integration", () => {
  afterAll(async () => {
    await getDbClient().$disconnect();
  });

  it("connects to live PostgreSQL 16, passes health check, and reads seeded defaults", async () => {
    const health = await checkDatabaseHealth();
    expect(health.status).toBe("healthy");

    const db = getDbClient();
    const settingsCount = await db.systemSetting.count();
    const providersCount = await db.aiProviderConfig.count();
    expect(settingsCount).toBe(4);
    expect(providersCount).toBe(3);

    const effective = await getEffectiveSystemSettings();
    expect(effective).toEqual({
      guestDemoLimit: 1,
      freeMonthlyGenerationLimit: 5,
      freeMaxSavedProjects: 5,
      maintenanceMode: false,
    });
  });
});
