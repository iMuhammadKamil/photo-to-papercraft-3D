import "server-only";
import { PrismaClient } from "@prisma/client";
import {
  DEFAULT_SYSTEM_LIMITS,
  SYSTEM_SETTING_KEYS,
} from "@/server/config/constants";
import { getDbClient } from "@/server/db/client";

export interface EffectiveSystemSettings {
  guestDemoLimit: number;
  freeMonthlyGenerationLimit: number;
  freeMaxSavedProjects: number;
  maintenanceMode: boolean;
}

function asPositiveInt(val: unknown, fallback: number): number {
  const num = typeof val === "number" ? val : Number(val);
  return Number.isInteger(num) && num >= 0 ? num : fallback;
}

export async function getEffectiveSystemSettings(
  client?: Pick<PrismaClient, "systemSetting">
): Promise<EffectiveSystemSettings> {
  const db = client ?? getDbClient();
  const rows = await db.systemSetting.findMany({
    where: {
      key: {
        in: Object.values(SYSTEM_SETTING_KEYS),
      },
    },
  });

  const byKey = new Map(rows.map((r) => [r.key, r.valueJson]));

  return {
    guestDemoLimit: asPositiveInt(
      byKey.get(SYSTEM_SETTING_KEYS.GUEST_DEMO_LIMIT),
      DEFAULT_SYSTEM_LIMITS.GUEST_DEMO_GENERATIONS_PER_SESSION
    ),
    freeMonthlyGenerationLimit: asPositiveInt(
      byKey.get(SYSTEM_SETTING_KEYS.FREE_MONTHLY_LIMIT),
      DEFAULT_SYSTEM_LIMITS.FREE_USER_GENERATIONS_PER_MONTH
    ),
    freeMaxSavedProjects: asPositiveInt(
      byKey.get(SYSTEM_SETTING_KEYS.FREE_MAX_PROJECTS),
      DEFAULT_SYSTEM_LIMITS.FREE_USER_MAX_SAVED_PROJECTS
    ),
    maintenanceMode:
      typeof byKey.get(SYSTEM_SETTING_KEYS.MAINTENANCE_MODE) === "boolean"
        ? (byKey.get(SYSTEM_SETTING_KEYS.MAINTENANCE_MODE) as boolean)
        : DEFAULT_SYSTEM_LIMITS.MAINTENANCE_MODE_DEFAULT,
  };
}
