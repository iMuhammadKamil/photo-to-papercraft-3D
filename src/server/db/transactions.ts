import "server-only";
import { Prisma, PrismaClient } from "@prisma/client";
import { getDbClient } from "@/server/db/client";

export type DbTransactionClient = Prisma.TransactionClient;

export interface TransactionOptions {
  isolationLevel?: Prisma.TransactionIsolationLevel;
  maxWaitMs?: number;
  timeoutMs?: number;
}

export async function withDbTransaction<T>(
  fn: (tx: DbTransactionClient) => Promise<T>,
  options: TransactionOptions = {},
  client?: PrismaClient
): Promise<T> {
  const db = client ?? getDbClient();
  return db.$transaction(fn, {
    isolationLevel:
      options.isolationLevel ?? Prisma.TransactionIsolationLevel.ReadCommitted,
    maxWait: options.maxWaitMs ?? 5_000,
    timeout: options.timeoutMs ?? 15_000,
  });
}
