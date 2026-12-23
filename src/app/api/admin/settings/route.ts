import "server-only";
import { z } from "zod";
import type { NextRequest } from "next/server";
import { requireAdmin } from "@/server/auth/guards";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import {
  getEffectiveSystemSettings,
} from "@/server/repositories/system-settings.repo";
import { SYSTEM_SETTING_KEYS } from "@/server/config/constants";

/** GET /api/admin/settings — effective system settings. */
export const GET = withApiHandler(async (request: NextRequest, ctx) => {
  const db = getDbClient();
  await requireAdmin(request, db);
  const settings = await getEffectiveSystemSettings(db);
  return apiSuccess({ settings }, { requestId: ctx.requestId });
});

const putSettingsSchema = z.object({
  guestDemoLimit: z.number().int().min(0).max(100).optional(),
  freeMonthlyGenerationLimit: z.number().int().min(0).max(1000).optional(),
  freeMaxSavedProjects: z.number().int().min(0).max(1000).optional(),
  maintenanceMode: z.boolean().optional(),
});

/** PUT /api/admin/settings — update system settings, audited. */
export const PUT = withApiHandler(async (request: NextRequest, ctx) => {
  const db = getDbClient();
  const admin = await requireAdmin(request, db);
  const body = putSettingsSchema.parse(await request.json());

  const updates: Array<{ key: string; value: string }> = [];
  if (body.guestDemoLimit !== undefined) {
    updates.push({ key: SYSTEM_SETTING_KEYS.GUEST_DEMO_LIMIT, value: String(body.guestDemoLimit) });
  }
  if (body.freeMonthlyGenerationLimit !== undefined) {
    updates.push({ key: SYSTEM_SETTING_KEYS.FREE_MONTHLY_LIMIT, value: String(body.freeMonthlyGenerationLimit) });
  }
  if (body.freeMaxSavedProjects !== undefined) {
    updates.push({ key: SYSTEM_SETTING_KEYS.FREE_MAX_PROJECTS, value: String(body.freeMaxSavedProjects) });
  }
  if (body.maintenanceMode !== undefined) {
    updates.push({ key: SYSTEM_SETTING_KEYS.MAINTENANCE_MODE, value: body.maintenanceMode ? "true" : "false" });
  }

  for (const update of updates) {
    await db.systemSetting.upsert({
      where: { key: update.key },
      update: { valueJson: update.value },
      create: { key: update.key, valueJson: update.value },
    });
  }

  if (updates.length > 0) {
    await db.adminAuditLog.create({
      data: {
        adminUserId: admin.id,
        action: "settings.updated",
        targetType: "system_settings",
        targetId: null,
        detailsJson: { updates },
      },
    });
  }

  const settings = await getEffectiveSystemSettings(db);
  return apiSuccess({ settings }, { requestId: ctx.requestId });
});
