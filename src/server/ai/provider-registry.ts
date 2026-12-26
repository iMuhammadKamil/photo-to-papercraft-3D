import "server-only";
import type { AiEngineType, PrismaClient } from "@prisma/client";
import { getDbClient } from "@/server/db/client";
import { ServiceUnavailableError } from "@/server/http/errors";
import { decryptSecret } from "@/server/security/crypto";

/**
 * Resolves the ordered AI provider chain (primary first, then backups) for an
 * engine type from the admin-managed `AiProviderConfig` table (Master Plan §13).
 *
 * API key precedence:
 * 1. `encryptedApiKey` stored in `AiProviderConfig` (decrypted with
 *    `SERVER_ENCRYPTION_KEY`) — admin-managed rotation, §16.6.
 * 2. Environment fallbacks (`GEMINI_API_KEY` / `GOOGLE_API_KEY` for Gemini,
 *    `PRIMARY_3D_API_KEY` / `BACKUP_3D_API_KEY` for image-to-3D providers).
 *
 * Providers without any usable key are skipped so a misconfigured backup can
 * never shadow a working primary. An empty chain fails fast with 503.
 */
export interface ResolvedAiProvider {
  configId: string;
  engineType: AiEngineType;
  providerKey: string;
  displayName: string;
  apiKey: string;
  isBackup: boolean;
}

const ENV_KEY_PATTERNS: Array<{
  providerRegex: RegExp;
  envKeys: readonly string[];
}> = [
  { providerRegex: /gemini|google/i, envKeys: ["GEMINI_API_KEY", "GOOGLE_API_KEY"] },
  { providerRegex: /meshy|tripo|image-to-3d|primary-3d|backup-3d/i, envKeys: ["PRIMARY_3D_API_KEY", "BACKUP_3D_API_KEY"] },
];

export function resolveProviderApiKeyFromEnv(providerKey: string): string | null {
  // Free local providers need no credential; any non-empty marker keeps them in the chain.
  if (/^local/i.test(providerKey)) return "local";
  for (const pattern of ENV_KEY_PATTERNS) {
    if (pattern.providerRegex.test(providerKey)) {
      for (const envKey of pattern.envKeys) {
        const value = process.env[envKey];
        if (value && value.trim().length > 0) return value.trim();
      }
    }
  }
  return null;
}

export interface ResolveProviderChainDeps {
  db?: Pick<PrismaClient, "aiProviderConfig">;
  encryptionKey?: string;
  envApiKeyResolver?: (providerKey: string) => string | null;
}

export async function resolveProviderChain(
  engineType: AiEngineType,
  deps: ResolveProviderChainDeps = {}
): Promise<ResolvedAiProvider[]> {
  const db = deps.db ?? getDbClient();
  const rows = await db.aiProviderConfig.findMany({
    where: { engineType, isEnabled: true },
    orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
  });

  const encryptionKey = deps.encryptionKey ?? process.env.SERVER_ENCRYPTION_KEY ?? "";
  const envApiKeyResolver = deps.envApiKeyResolver ?? resolveProviderApiKeyFromEnv;

  const chain: ResolvedAiProvider[] = [];
  for (const row of rows) {
    let apiKey: string | null = null;
    if (row.encryptedApiKey && encryptionKey) {
      try {
        apiKey = decryptSecret(row.encryptedApiKey, encryptionKey);
      } catch {
        // Corrupted stored secret: fall through to env resolution for this row.
        apiKey = null;
      }
    }
    if (!apiKey) {
      apiKey = envApiKeyResolver(row.providerKey);
    }
    if (!apiKey) continue;

    chain.push({
      configId: row.id,
      engineType: row.engineType,
      providerKey: row.providerKey,
      displayName: row.displayName,
      apiKey,
      isBackup: !row.isPrimary,
    });
  }

  if (chain.length === 0) {
    throw new ServiceUnavailableError(
      "No enabled AI provider with valid credentials is configured for this engine. Please try again later.",
      false
    );
  }
  return chain;
}

/**
 * Persists a health observation on the provider config row. Failures are
 * swallowed — health telemetry must never break generation.
 */
export async function recordProviderHealth(
  configId: string,
  status: "healthy" | "degraded" | "unreachable",
  db?: Pick<PrismaClient, "aiProviderConfig">
): Promise<void> {
  try {
    const client = db ?? getDbClient();
    await client.aiProviderConfig.update({
      where: { id: configId },
      data: { lastHealthStatus: status, lastHealthCheckedAt: new Date() },
    });
  } catch {
    // Telemetry only: unit tests without a database, or transient DB issues,
    // must never break generation.
  }
}
