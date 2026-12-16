import "server-only";
import type { NextRequest } from "next/server";
import type { PrismaClient } from "@prisma/client";
import { getDbClient } from "@/server/db/client";
import { getCurrentAuth, type CurrentAuth } from "@/server/auth/current-auth";
import type { ResolvedSessionUser } from "@/server/auth/session-service";
import {
  ForbiddenError,
  ServiceUnavailableError,
  UnauthorizedError,
} from "@/server/http/errors";
import { getEffectiveSystemSettings } from "@/server/repositories/system-settings.repo";

export async function requireUser(
  request: NextRequest,
  db: PrismaClient = getDbClient()
): Promise<ResolvedSessionUser> {
  const auth = await getCurrentAuth(request, db);
  if (auth.kind !== "user") {
    throw new UnauthorizedError();
  }
  return auth.user;
}

export async function requireAdmin(
  request: NextRequest,
  db: PrismaClient = getDbClient()
): Promise<ResolvedSessionUser> {
  const user = await requireUser(request, db);
  if (user.role !== "ADMIN") {
    throw new ForbiddenError("Administrator access is required.");
  }
  return user;
}

/**
 * Blocks non-admin mutations when maintenance_mode is enabled (Master Plan §16.7).
 */
export async function assertNotInMaintenance(
  db: Pick<PrismaClient, "systemSetting"> = getDbClient(),
  auth?: CurrentAuth
): Promise<void> {
  if (auth?.kind === "user" && auth.user.role === "ADMIN") {
    return;
  }
  const { maintenanceMode } = await getEffectiveSystemSettings(db);
  if (maintenanceMode) {
    throw new ServiceUnavailableError(
      "Kami Studio is currently undergoing scheduled maintenance. New generations are temporarily paused.",
      true
    );
  }
}
