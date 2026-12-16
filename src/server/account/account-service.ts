import "server-only";
import type { PrismaClient, ThemePreference } from "@prisma/client";
import { verifyPassword } from "@/server/auth/password";
import { hashSessionToken } from "@/server/auth/tokens";
import { getDbClient } from "@/server/db/client";
import { withDbTransaction } from "@/server/db/transactions";
import {
  InvalidCredentialsError,
  NotFoundError,
  ServiceUnavailableError,
  UnauthorizedError,
  ValidationError,
} from "@/server/http/errors";
import {
  createStorageService,
  type StoragePort,
} from "@/server/storage/storage-service";

export const ACCOUNT_DELETION_CONSTANTS = {
  CONFIRMATION_PHRASE: "DELETE MY ACCOUNT",
  OAUTH_RECENT_SESSION_MAX_AGE_MS: 15 * 60 * 1000, // 15 minutes
} as const;

export interface UpdateAccountProfileInput {
  name?: string | null;
  themePreference?: ThemePreference;
  notifyInApp?: boolean;
  notifyEmail?: boolean;
  notifyBrowser?: boolean;
}

export interface AccountProfileView {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  role: string;
  themePreference: ThemePreference;
  notifyInApp: boolean;
  notifyEmail: boolean;
  notifyBrowser: boolean;
}

export interface CollectedStoragePurgePlan {
  prefixes: string[];
  explicitKeys: string[];
}

export async function updateAccountProfile(
  userId: string,
  input: UpdateAccountProfileInput,
  db: Pick<PrismaClient, "user"> = getDbClient()
): Promise<AccountProfileView> {
  const data: Record<string, unknown> = {};
  if (input.name !== undefined) data.name = input.name;
  if (input.themePreference !== undefined) {
    data.themePreference = input.themePreference;
  }
  if (input.notifyInApp !== undefined) data.notifyInApp = input.notifyInApp;
  if (input.notifyEmail !== undefined) data.notifyEmail = input.notifyEmail;
  if (input.notifyBrowser !== undefined) {
    data.notifyBrowser = input.notifyBrowser;
  }

  return db.user.update({
    where: { id: userId },
    data,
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
}

function addKeyIfPresent(set: Set<string>, key: string | null | undefined) {
  if (typeof key === "string" && key.trim().startsWith("private/")) {
    set.add(key.trim());
  }
}

/**
 * Collects every private storage prefix and explicit object key owned by a user
 * across UploadedImages, Projects, 3D Models, Papercraft Documents/Sheets, and
 * Assembly Guides/Steps so zero cloud files can be orphaned.
 */
export async function collectUserStoragePurgePlan(
  db: Pick<PrismaClient, "uploadedImage" | "project" | "generationJob">,
  userId: string
): Promise<CollectedStoragePurgePlan> {
  const prefixes = new Set<string>([
    `private/uploads/${userId}/`,
    `private/projects/${userId}/`,
  ]);
  const explicitKeys = new Set<string>();

  const [images, jobs, projects] = await Promise.all([
    db.uploadedImage.findMany({
      where: { ownerUserId: userId },
      select: { storageKey: true },
    }),
    db.generationJob.findMany({
      where: { userId },
      select: { id: true },
    }),
    db.project.findMany({
      where: { userId },
      select: {
        model3D: {
          select: {
            glbStorageKey: true,
            objStorageKey: true,
            stlStorageKey: true,
          },
        },
        papercraftDocument: {
          select: {
            pdfStorageKey: true,
            sheets: { select: { previewSvgStorageKey: true } },
          },
        },
        assemblyGuide: {
          select: {
            pdfStorageKey: true,
            steps: { select: { diagramSvgStorageKey: true } },
          },
        },
      },
    }),
  ]);

  for (const job of jobs) {
    prefixes.add(`private/jobs/${job.id}/`);
  }
  for (const img of images) {
    addKeyIfPresent(explicitKeys, img.storageKey);
  }
  for (const proj of projects) {
    if (proj.model3D) {
      addKeyIfPresent(explicitKeys, proj.model3D.glbStorageKey);
      addKeyIfPresent(explicitKeys, proj.model3D.objStorageKey);
      addKeyIfPresent(explicitKeys, proj.model3D.stlStorageKey);
    }
    if (proj.papercraftDocument) {
      addKeyIfPresent(explicitKeys, proj.papercraftDocument.pdfStorageKey);
      for (const sheet of proj.papercraftDocument.sheets) {
        addKeyIfPresent(explicitKeys, sheet.previewSvgStorageKey);
      }
    }
    if (proj.assemblyGuide) {
      addKeyIfPresent(explicitKeys, proj.assemblyGuide.pdfStorageKey);
      for (const step of proj.assemblyGuide.steps) {
        addKeyIfPresent(explicitKeys, step.diagramSvgStorageKey);
      }
    }
  }

  return {
    prefixes: [...prefixes],
    explicitKeys: [...explicitKeys],
  };
}

/**
 * Purges all private storage objects for a user already in `PENDING_DELETION`
 * and then performs the hard relational purge inside a DB transaction.
 *
 * Ordering invariant:
 * - Storage keys/prefixes are deleted BEFORE deleting DB rows.
 * - If R2/storage throws partway through, the user stays locked in
 *   `PENDING_DELETION` (all sessions already revoked) and every DB asset key
 *   remains intact so `retryPendingAccountDeletions` can finish cleanly.
 */
export async function finalizePendingAccountDeletion(
  userId: string,
  options: {
    db?: PrismaClient;
    storage?: StoragePort;
  } = {}
): Promise<{ purgedPrefixes: number; purgedExplicitKeys: number }> {
  const db = options.db ?? getDbClient();
  const storage = options.storage ?? createStorageService();

  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, status: true },
  });
  if (!user) {
    return { purgedPrefixes: 0, purgedExplicitKeys: 0 };
  }
  if (user.status !== "PENDING_DELETION") {
    throw new ValidationError(
      "Account must be in PENDING_DELETION before finalizing purge."
    );
  }

  const plan = await collectUserStoragePurgePlan(db, userId);

  try {
    for (const key of plan.explicitKeys) {
      await storage.deletePrivateObject(key);
    }
    for (const prefix of plan.prefixes) {
      await storage.deleteObjectsByPrefix(prefix);
    }
  } catch {
    throw new ServiceUnavailableError(
      "Your account has been locked for deletion and signed out, but cloud file cleanup encountered a temporary storage error. Deletion will finish automatically on retry.",
      true
    );
  }

  // Hard relational delete in strict FK-safe order (`Restrict` relations first).
  await withDbTransaction(
    async (tx) => {
      await tx.project.deleteMany({ where: { userId } });
      await tx.generationJob.deleteMany({ where: { userId } });
      await tx.uploadedImage.deleteMany({ where: { ownerUserId: userId } });
      await tx.user.deleteMany({ where: { id: userId } });
    },
    {},
    db
  );

  return {
    purgedPrefixes: plan.prefixes.length,
    purgedExplicitKeys: plan.explicitKeys.length,
  };
}

/**
 * Master Plan §17.2 Five-Step Verified Permanent Account Deletion:
 * 1. Explicit confirmation phrase (`"DELETE MY ACCOUNT"`).
 * 2. Secure re-verification (password check for password accounts, or fresh
 *    session <= 15 min for Google-only accounts).
 * 3. Phase A (DB Lock & Revoke): Atomically locks `user.status = PENDING_DELETION`
 *    and deletes all `Session` rows BEFORE touching external storage (ensuring
 *    partial storage errors can NEVER leave an active account with missing files).
 * 4. Phase B (Storage Purge): Purges all private objects & prefixes in R2/storage.
 * 5. Hard DB Removal: Removes projects, jobs, uploaded images, and the user row.
 */
export async function requestAndExecuteAccountDeletion(params: {
  userId: string;
  sessionToken: string | undefined | null;
  confirmation: string;
  password?: string;
  db?: PrismaClient;
  storage?: StoragePort;
  now?: Date;
}): Promise<{ deleted: true; purgedPrefixes: number; purgedExplicitKeys: number }> {
  if (
    params.confirmation.trim() !==
    ACCOUNT_DELETION_CONSTANTS.CONFIRMATION_PHRASE
  ) {
    throw new ValidationError(
      `Please type "${ACCOUNT_DELETION_CONSTANTS.CONFIRMATION_PHRASE}" to confirm permanent account deletion.`
    );
  }

  const db = params.db ?? getDbClient();
  const now = params.now ?? new Date();

  const user = await db.user.findUnique({
    where: { id: params.userId },
    select: { id: true, passwordHash: true, status: true },
  });
  if (!user) {
    throw new NotFoundError("Account not found.");
  }

  if (user.passwordHash) {
    if (!params.password || params.password.length === 0) {
      throw new ValidationError(
        "Current password is required to permanently delete your account."
      );
    }
    const ok = await verifyPassword(params.password, user.passwordHash);
    if (!ok) {
      throw new InvalidCredentialsError("Incorrect password.");
    }
  } else {
    if (!params.sessionToken) {
      throw new UnauthorizedError(
        "Please sign in again with Google before deleting your account."
      );
    }
    const currentSession = await db.session.findUnique({
      where: { tokenHash: hashSessionToken(params.sessionToken) },
      select: { userId: true, createdAt: true, expiresAt: true },
    });
    if (
      !currentSession ||
      currentSession.userId !== user.id ||
      currentSession.expiresAt <= now ||
      now.getTime() - currentSession.createdAt.getTime() >
        ACCOUNT_DELETION_CONSTANTS.OAUTH_RECENT_SESSION_MAX_AGE_MS
    ) {
      throw new UnauthorizedError(
        "For your security, please sign in again with Google within 15 minutes before deleting your account."
      );
    }
  }

  // Phase A: Lock account to PENDING_DELETION + revoke all sessions atomically
  // BEFORE deleting a single file from storage.
  await withDbTransaction(
    async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { status: "PENDING_DELETION" },
      });
      await tx.session.deleteMany({ where: { userId: user.id } });
    },
    {},
    db
  );

  // Phase B: Purge storage first, then hard-delete DB records.
  const purgeStats = await finalizePendingAccountDeletion(user.id, {
    db,
    storage: params.storage,
  });

  return { deleted: true, ...purgeStats };
}

/**
 * Idempotent sweeper/retry helper for accounts stuck in `PENDING_DELETION`
 * after a transient Cloudflare R2 outage.
 */
export async function retryPendingAccountDeletions(options: {
  db?: PrismaClient;
  storage?: StoragePort;
  batchSize?: number;
} = {}): Promise<{
  attempted: number;
  completedUserIds: string[];
  failedUserIds: string[];
}> {
  const db = options.db ?? getDbClient();
  const storage = options.storage ?? createStorageService();

  const pendingUsers = await db.user.findMany({
    where: { status: "PENDING_DELETION" },
    select: { id: true },
    take: options.batchSize ?? 25,
    orderBy: { updatedAt: "asc" },
  });

  const completedUserIds: string[] = [];
  const failedUserIds: string[] = [];

  for (const u of pendingUsers) {
    try {
      await finalizePendingAccountDeletion(u.id, { db, storage });
      completedUserIds.push(u.id);
    } catch {
      failedUserIds.push(u.id);
    }
  }

  return {
    attempted: pendingUsers.length,
    completedUserIds,
    failedUserIds,
  };
}
