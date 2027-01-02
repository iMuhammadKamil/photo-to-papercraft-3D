import "server-only";
import type { PrismaClient } from "@prisma/client";

export const DEFAULT_UPLOAD_RETENTION_DAYS = 7;

/**
 * Phase 7 privacy hygiene: automatically deletes expired uploaded source photos
 * older than `retentionDays` from private cloud storage and marks/cleans them.
 */
export async function purgeExpiredUploadedImages(params: {
  db: Pick<PrismaClient, "uploadedImage">;
  storage: { deletePrivateObjects(keys: string[]): Promise<unknown> };
  retentionDays?: number;
  now?: Date;
}): Promise<{ deletedCount: number }> {
  const days = params.retentionDays ?? DEFAULT_UPLOAD_RETENTION_DAYS;
  const now = params.now ?? new Date();
  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

  const expired = await params.db.uploadedImage.findMany({
    where: { createdAt: { lt: cutoff } },
    select: { id: true, storageKey: true },
    take: 200,
  });

  if (expired.length === 0) return { deletedCount: 0 };

  await params.storage.deletePrivateObjects(expired.map((u) => u.storageKey));
  await params.db.uploadedImage.deleteMany({
    where: { id: { in: expired.map((u) => u.id) } },
  });

  return { deletedCount: expired.length };
}
