import "server-only";
import { z } from "zod";
import type { NextRequest } from "next/server";
import { updateAccountProfile } from "@/server/account/account-service";
import { requireUser } from "@/server/auth/guards";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { THEME_PREFERENCES } from "@/shared/types/domain";

const updateProfileSchema = z
  .object({
    name: z
      .union([z.string().trim().min(1).max(80), z.null()])
      .optional(),
    themePreference: z.enum(THEME_PREFERENCES).optional(),
    notifyInApp: z.boolean().optional(),
    notifyEmail: z.boolean().optional(),
    notifyBrowser: z.boolean().optional(),
  })
  .refine(
    (obj) => Object.values(obj).some((val) => val !== undefined),
    "At least one profile setting must be provided."
  );

export const PATCH = withApiHandler(async (request: NextRequest, ctx) => {
  const db = getDbClient();
  const sessionUser = await requireUser(request, db);
  const body = updateProfileSchema.parse(await request.json());

  const profile = await updateAccountProfile(sessionUser.id, body, db);
  return apiSuccess({ profile }, { requestId: ctx.requestId });
});
