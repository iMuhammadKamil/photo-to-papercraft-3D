import "server-only";
import { PrismaClient } from "@prisma/client";
import { getServerEnv } from "@/server/config/env";

const globalForPrisma = globalThis as unknown as {
  __kamiPrisma?: PrismaClient;
};

function createPrismaClient(): PrismaClient {
  const env = getServerEnv();
  return new PrismaClient({
    datasources: {
      db: {
        url: env.DATABASE_URL,
      },
    },
    log: env.LOG_LEVEL === "debug" ? ["query", "warn", "error"] : ["warn", "error"],
  });
}

export function getDbClient(): PrismaClient {
  if (!globalForPrisma.__kamiPrisma) {
    globalForPrisma.__kamiPrisma = createPrismaClient();
  }
  return globalForPrisma.__kamiPrisma;
}

export interface DatabaseHealthResult {
  status: "healthy" | "unreachable";
  latencyMs: number;
  error?: string;
}

/**
 * Executes a lightweight read-only `SELECT 1` probe against PostgreSQL.
 * Sanitizes any connection error so database URLs, hosts, or passwords are never exposed.
 */
export async function checkDatabaseHealth(
  client?: Pick<PrismaClient, "$queryRaw">
): Promise<DatabaseHealthResult> {
  const started = performance.now();
  try {
    const db = client ?? getDbClient();
    await db.$queryRaw`SELECT 1`;
    return {
      status: "healthy",
      latencyMs: Math.round(performance.now() - started),
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - started);
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as { code?: unknown }).code)
        : "DB_CONNECTION_ERROR";
    return {
      status: "unreachable",
      latencyMs,
      error: `Database probe failed (${code})`,
    };
  }
}
