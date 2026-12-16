import { loadEnvConfig } from "@next/env";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, describe, expect, it } from "vitest";
import {
  ACCOUNT_DELETION_CONSTANTS,
  requestAndExecuteAccountDeletion,
  retryPendingAccountDeletions,
  updateAccountProfile,
} from "@/server/account/account-service";
import { upsertGoogleUserAndAccount } from "@/server/auth/google-oauth";
import {
  assertNotInMaintenance,
  requireAdmin,
  requireUser,
} from "@/server/auth/guards";
import { hashPassword } from "@/server/auth/password";
import {
  createUserSession,
  resolveUserSession,
} from "@/server/auth/session-service";
import { AUTH_CONSTANTS } from "@/server/config/constants";
import { getDbClient } from "@/server/db/client";
import {
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  StorageFullError,
  UnauthorizedError,
} from "@/server/http/errors";
import {
  assertGenerationQuotaAvailable,
  consumeMonthlyGenerationQuota,
  withProjectStorageSlot,
} from "@/server/quotas/quota-service";
import { decryptSecret } from "@/server/security/crypto";
import {
  LocalDevPrivateStorageAdapter,
  assertProjectOwnerMutationAccess,
  assertProjectReadAccess,
  type StoragePort,
} from "@/server/storage/storage-service";

loadEnvConfig(process.cwd());

const db = getDbClient();
const runId = crypto.randomUUID().slice(0, 8);
const createdUserIds: string[] = [];
const tempDirs: string[] = [];
const TEST_ENC_KEY = crypto.randomBytes(32).toString("base64");

afterAll(async () => {
  if (createdUserIds.length > 0) {
    await db.project.deleteMany({ where: { userId: { in: createdUserIds } } });
    await db.generationJob.deleteMany({
      where: { userId: { in: createdUserIds } },
    });
    await db.uploadedImage.deleteMany({
      where: { ownerUserId: { in: createdUserIds } },
    });
    await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  for (const dir of tempDirs) {
    await fs.rm(dir, { recursive: true, force: true });
  }
  await db.$disconnect();
});

describe("Phase 2B End-to-End Live PostgreSQL 16 Lifecycle Integration", () => {
  it("executes auth/RBAC, encrypted Google OAuth linking, profile update, quota/storage limits, private storage ACLs, and storage-resilient two-phase account deletion", async () => {
    const tmpStorageRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), `kami-p2b-live-${runId}-`)
    );
    tempDirs.push(tmpStorageRoot);

    const realLocalStorage = new LocalDevPrivateStorageAdapter({
      rootDir: tmpStorageRoot,
      appOrigin: "http://localhost:3000",
      signingSecret: "phase2b-live-test-secret",
    });

    // 1. Register a password user + active session + verify requireUser / requireAdmin / maintenance check
    const email = `p2b-e2e-${runId}@test.local`;
    const passwordPlain = "phase2b-strong-pass-99";
    const createdUser = await db.user.create({
      data: {
        email,
        passwordHash: await hashPassword(passwordPlain),
        name: "Initial User",
      },
      select: { id: true, email: true },
    });
    createdUserIds.push(createdUser.id);

    const { token: sessionToken } = await createUserSession(
      db,
      createdUser.id,
      { ipAddress: "127.0.0.1", userAgent: "vitest-e2e" }
    );

    const authedRequest = new NextRequest(
      "http://localhost:3000/api/account/profile",
      {
        headers: {
          cookie: `${AUTH_CONSTANTS.USER_SESSION_COOKIE}=${sessionToken}`,
        },
      }
    );

    const guardUser = await requireUser(authedRequest, db);
    expect(guardUser.id).toBe(createdUser.id);
    await expect(requireAdmin(authedRequest, db)).rejects.toBeInstanceOf(
      ForbiddenError
    );
    await expect(
      assertNotInMaintenance(db, { kind: "user", user: guardUser })
    ).resolves.toBeUndefined();

    // 2. Link a verified Google OAuth identity to the existing password user with AES-256-GCM encrypted tokens
    const linkedUser = await upsertGoogleUserAndAccount({
      db,
      profile: {
        sub: `google-sub-${runId}`,
        email,
        email_verified: true,
        name: "Google Name",
        picture: "https://lh3.googleusercontent.com/a/kamil",
      },
      tokens: {
        access_token: "ya29.live-access-secret",
        refresh_token: "1//live-refresh-secret",
        expires_in: 3600,
      },
      tokenEncryptionKeyBase64: TEST_ENC_KEY,
    });
    expect(linkedUser.id).toBe(createdUser.id);

    const storedAuthAccount = await db.authAccount.findUnique({
      where: {
        provider_providerAccountId: {
          provider: "google",
          providerAccountId: `google-sub-${runId}`,
        },
      },
    });
    expect(storedAuthAccount?.userId).toBe(createdUser.id);
    expect(storedAuthAccount?.accessTokenEnc).not.toContain(
      "ya29.live-access-secret"
    );
    expect(
      decryptSecret(storedAuthAccount!.accessTokenEnc!, TEST_ENC_KEY)
    ).toBe("ya29.live-access-secret");
    expect(
      decryptSecret(storedAuthAccount!.refreshTokenEnc!, TEST_ENC_KEY)
    ).toBe("1//live-refresh-secret");

    // 3. Update account profile settings
    const updatedProfile = await updateAccountProfile(
      createdUser.id,
      {
        name: "Muhammad Kamil",
        themePreference: "DARK",
        notifyBrowser: true,
      },
      db
    );
    expect(updatedProfile).toMatchObject({
      name: "Muhammad Kamil",
      themePreference: "DARK",
      notifyBrowser: true,
    });

    // 4. Write private storage assets, consume monthly quota, and enforce transactional project storage cap
    const imageKey = `private/uploads/${createdUser.id}/job-1/corgi.png`;
    const glbKey = `private/projects/${createdUser.id}/proj-1/model.glb`;
    await realLocalStorage.putPrivateObject({
      key: imageKey,
      body: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      contentType: "image/png",
    });
    await realLocalStorage.putPrivateObject({
      key: glbKey,
      body: new Uint8Array([103, 108, 84, 70]),
      contentType: "model/gltf-binary",
    });

    await assertGenerationQuotaAvailable(createdUser.id, db);
    const quotaAfterOne = await consumeMonthlyGenerationQuota(
      createdUser.id,
      db
    );
    expect(quotaAfterOne.used).toBe(1);

    const imgRecord = await db.uploadedImage.create({
      data: {
        ownerUserId: createdUser.id,
        storageKey: imageKey,
        originalFileName: "corgi.png",
        mimeType: "image/png",
        sizeBytes: 8,
        sha256Hash: "b".repeat(64),
        suitabilityStatus: "ELIGIBLE",
      },
    });
    const jobRecord = await db.generationJob.create({
      data: {
        userId: createdUser.id,
        uploadedImageId: imgRecord.id,
        qualityLevel: "STANDARD",
        status: "COMPLETED",
        currentStage: 9,
      },
    });

    const projectRecord = await withProjectStorageSlot(
      createdUser.id,
      async (tx) =>
        tx.project.create({
          data: {
            userId: createdUser.id,
            generationJobId: jobRecord.id,
            uploadedImageId: imgRecord.id,
            title: "Low-Poly Corgi",
            qualityLevel: "STANDARD",
            subjectSummary: "Corgi",
            educationalOverview: "Pembroke Welsh Corgi",
            model3D: {
              create: {
                glbStorageKey: glbKey,
                glbSizeBytes: 4,
                polygonCount: 120,
                partsCount: 6,
                isManifoldValidated: true,
              },
            },
          },
        }),
      { client: db, maxProjectsOverride: 1 }
    );

    // Enforces maxProjectsOverride=1 on second attempt with exact §10.3 StorageFullError
    await expect(
      withProjectStorageSlot(createdUser.id, async () => "unreachable", {
        client: db,
        maxProjectsOverride: 1,
      })
    ).rejects.toBeInstanceOf(StorageFullError);

    // Private project ACL verification
    expect(
      assertProjectReadAccess(projectRecord, { kind: "user", user: guardUser })
    ).toEqual({ accessMode: "owner" });
    expect(() =>
      assertProjectOwnerMutationAccess(projectRecord, {
        kind: "user",
        user: { ...guardUser, id: "other-user", role: "ADMIN" },
      })
    ).toThrow(ForbiddenError);

    // 5. Simulate mid-purge storage failure during permanent account deletion
    let failNextPrefix = true;
    const flakyStorage: StoragePort = {
      backend: "local",
      putPrivateObject: (i) => realLocalStorage.putPrivateObject(i),
      getPrivateObject: (k) => realLocalStorage.getPrivateObject(k),
      getSignedDownloadUrl: (p) => realLocalStorage.getSignedDownloadUrl(p),
      deletePrivateObject: (k) => realLocalStorage.deletePrivateObject(k),
      deleteObjectsByPrefix: async (prefix) => {
        if (failNextPrefix) {
          failNextPrefix = false;
          throw new ServiceUnavailableError("Simulated transient R2 outage");
        }
        return realLocalStorage.deleteObjectsByPrefix(prefix);
      },
    };

    await expect(
      requestAndExecuteAccountDeletion({
        userId: createdUser.id,
        sessionToken,
        confirmation: ACCOUNT_DELETION_CONSTANTS.CONFIRMATION_PHRASE,
        password: passwordPlain,
        db,
        storage: flakyStorage,
      })
    ).rejects.toBeInstanceOf(ServiceUnavailableError);

    // Verify Phase A locked the account & revoked all sessions while keeping DB asset metadata intact
    const lockedUser = await db.user.findUnique({
      where: { id: createdUser.id },
      select: { status: true },
    });
    expect(lockedUser?.status).toBe("PENDING_DELETION");
    expect(await resolveUserSession(db, sessionToken)).toBeNull();
    await expect(requireUser(authedRequest, db)).rejects.toBeInstanceOf(
      UnauthorizedError
    );
    expect(
      await db.project.count({ where: { userId: createdUser.id } })
    ).toBe(1);

    // 6. Retry pending account deletions -> finishes storage purge + hard relational deletion cleanly
    const retryResult = await retryPendingAccountDeletions({
      db,
      storage: realLocalStorage,
    });
    expect(retryResult.completedUserIds).toContain(createdUser.id);

    expect(
      await db.user.findUnique({ where: { id: createdUser.id } })
    ).toBeNull();
    expect(
      await db.project.count({ where: { userId: createdUser.id } })
    ).toBe(0);
    expect(
      await db.uploadedImage.count({ where: { ownerUserId: createdUser.id } })
    ).toBe(0);
    await expect(
      realLocalStorage.getPrivateObject(imageKey)
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      realLocalStorage.getPrivateObject(glbKey)
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
