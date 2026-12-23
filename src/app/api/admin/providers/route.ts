import "server-only";
import { z } from "zod";
import type { NextRequest } from "next/server";
import { requireAdmin } from "@/server/auth/guards";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { NotFoundError } from "@/server/http/errors";
import { encryptSecret } from "@/server/security/crypto";
import { getServerEnv } from "@/server/config/env";

/**
 * AI provider configuration (encrypted credential vault).
 * GET  — lists providers; API keys are NEVER returned (only a hasStoredKey
 *        flag and the last health status).
 * PUT  — updates enable/primary/display-name and stores a NEW API key
 *        encrypted at rest with SERVER_ENCRYPTION_KEY. Audited.
 */
export const GET = withApiHandler(async (request: NextRequest, ctx) => {
  const db = getDbClient();
  await requireAdmin(request, db);

  const providers = await db.aiProviderConfig.findMany({
    orderBy: [{ engineType: "asc" }, { isPrimary: "desc" }, { createdAt: "asc" }],
    select: {
      id: true,
      engineType: true,
      providerKey: true,
      displayName: true,
      isEnabled: true,
      isPrimary: true,
      lastHealthStatus: true,
      lastHealthCheckedAt: true,
      encryptedApiKey: true,
      createdAt: true,
    },
  });

  return apiSuccess(
    {
      providers: providers.map((provider) => ({
        id: provider.id,
        engineType: provider.engineType,
        providerKey: provider.providerKey,
        displayName: provider.displayName,
        isEnabled: provider.isEnabled,
        isPrimary: provider.isPrimary,
        lastHealthStatus: provider.lastHealthStatus,
        lastHealthCheckedAt: provider.lastHealthCheckedAt,
        hasStoredKey: Boolean(provider.encryptedApiKey),
        createdAt: provider.createdAt,
      })),
    },
    { requestId: ctx.requestId }
  );
});

const putProviderSchema = z.object({
  configId: z.string().uuid(),
  displayName: z.string().trim().min(1).max(80).optional(),
  isEnabled: z.boolean().optional(),
  isPrimary: z.boolean().optional(),
  /** New plaintext API key; stored encrypted, never returned. */
  apiKey: z.string().trim().min(8).max(512).optional(),
});

export const PUT = withApiHandler(async (request: NextRequest, ctx) => {
  const db = getDbClient();
  const admin = await requireAdmin(request, db);
  const body = putProviderSchema.parse(await request.json());

  const provider = await db.aiProviderConfig.findUnique({
    where: { id: body.configId },
    select: { id: true, providerKey: true, engineType: true, isPrimary: true, isEnabled: true },
  });
  if (!provider) throw new NotFoundError("AI provider configuration not found.");

  // A provider becoming primary demotes the previous primary of its engine.
  if (body.isPrimary) {
    await db.aiProviderConfig.updateMany({
      where: { engineType: provider.engineType, isPrimary: true, NOT: { id: provider.id } },
      data: { isPrimary: false },
    });
  }

  const env = getServerEnv();
  const updated = await db.aiProviderConfig.update({
    where: { id: provider.id },
    data: {
      ...(body.displayName ? { displayName: body.displayName } : {}),
      ...(body.isEnabled !== undefined ? { isEnabled: body.isEnabled } : {}),
      ...(body.isPrimary !== undefined ? { isPrimary: body.isPrimary } : {}),
      ...(body.apiKey && env.SERVER_ENCRYPTION_KEY
        ? { encryptedApiKey: encryptSecret(body.apiKey, env.SERVER_ENCRYPTION_KEY) }
        : {}),
    },
    select: { id: true, providerKey: true, displayName: true, isEnabled: true, isPrimary: true },
  });

  await db.adminAuditLog.create({
    data: {
      adminUserId: admin.id,
      action: "provider.updated",
      targetType: "ai_provider_config",
      targetId: provider.id,
      detailsJson: {
        providerKey: provider.providerKey,
        enabled: body.isEnabled,
        primary: body.isPrimary,
        apiKeyRotated: Boolean(body.apiKey),
      },
    },
  });

  return apiSuccess({ provider: updated }, { requestId: ctx.requestId });
});
