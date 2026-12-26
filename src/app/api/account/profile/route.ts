import "server-only";
import { z } from "zod";
import type { NextRequest } from "next/server";
import { updateAccountProfile } from "@/server/account/account-service";
import { requireUser } from "@/server/auth/guards";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { ForbiddenError } from "@/server/http/errors";
import { isDemoAccountEmail } from "@/shared/constants/demo-account";
import { THEME_PREFERENCES } from "@/shared/types/domain";

/** GET /api/account/profile — the signed-in user's profile and preferences. */
export const GET = withApiHandler(async (request: NextRequest, ctx) => {
  const db = getDbClient();
  const sessionUser = await requireUser(request, db);
  const user = await db.user.findUnique({
    where: { id: sessionUser.id },
    select: {
      id: true,
      email: true,
      name: true,
      avatarUrl: true,
      role: true,
      themePreference: true,
      notifyInApp: true,
      notifyEmail: true,
      notifyBrowser: true,
    },
  });
  if (!user) {
    // Session valid but user row gone (deleted account): force re-auth.
    const { UnauthorizedError } = await import("@/server/http/errors");
    throw new UnauthorizedError();
  }
  return apiSuccess({ profile: user }, { requestId: ctx.requestId });
});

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
  if (isDemoAccountEmail(sessionUser.email)) {
    throw new ForbiddenError(
      "The shared public demo account cannot be modified. Create a free personal account to customize profile settings."
    );
  }
  const body = updateProfileSchema.parse(await request.json());

  const profile = await updateAccountProfile(sessionUser.id, body, db);
  return apiSuccess({ profile }, { requestId: ctx.requestId });
});
