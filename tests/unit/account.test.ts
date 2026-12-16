import { NextRequest, type NextResponse } from "next/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCOUNT_DELETION_CONSTANTS,
  requestAndExecuteAccountDeletion,
  retryPendingAccountDeletions,
} from "@/server/account/account-service";
import { hashPassword } from "@/server/auth/password";
import { hashSessionToken } from "@/server/auth/tokens";
import { AUTH_CONSTANTS } from "@/server/config/constants";
import { resetServerEnvCacheForTests } from "@/server/config/env";
import {
  InvalidCredentialsError,
  ServiceUnavailableError,
  UnauthorizedError,
  ValidationError,
} from "@/server/http/errors";
import { clearRateLimitBucketsForTests } from "@/server/security/rate-limit";
import type { StoragePort } from "@/server/storage/storage-service";

const { getDbClientMock, createStorageServiceMock } = vi.hoisted(() => ({
  getDbClientMock: vi.fn(),
  createStorageServiceMock: vi.fn(),
}));
vi.mock("@/server/db/client", () => ({ getDbClient: getDbClientMock }));
vi.mock("@/server/storage/storage-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/storage/storage-service")>();
  return {
    ...actual,
    createStorageService: createStorageServiceMock,
  };
});

interface InMemoryAccountState {
  user: {
    id: string;
    email: string;
    name: string | null;
    avatarUrl: string | null;
    role: "USER" | "ADMIN";
    status: "ACTIVE" | "SUSPENDED" | "PENDING_DELETION" | "DELETED";
    emailVerified: boolean;
    passwordHash: string | null;
    themePreference: "LIGHT" | "DARK" | "SYSTEM";
    notifyInApp: boolean;
    notifyEmail: boolean;
    notifyBrowser: boolean;
  } | null;
  sessions: Array<{
    id: string;
    userId: string;
    tokenHash: string;
    createdAt: Date;
    expiresAt: Date;
  }>;
  images: Array<{ id: string; ownerUserId: string; storageKey: string }>;
  jobs: Array<{ id: string; userId: string }>;
  projects: Array<{
    id: string;
    userId: string;
    glbStorageKey: string;
    papercraftPdfKey: string;
    assemblyPdfKey: string;
  }>;
}

function createStatefulAccountMockDb(state: InMemoryAccountState) {
  const db = {
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.user && state.user.id === where.id ? { ...state.user } : null
      ),
      findMany: vi.fn(async ({ where }: { where: { status?: string } }) =>
        state.user && (!where.status || state.user.status === where.status)
          ? [{ id: state.user.id }]
          : []
      ),
      update: vi.fn(
        async ({ data }: { where: { id: string }; data: Record<string, unknown> }) => {
          if (!state.user) throw new Error("User missing");
          Object.assign(state.user, data);
          return { ...state.user };
        }
      ),
      deleteMany: vi.fn(async ({ where }: { where: { id: string } }) => {
        if (state.user && state.user.id === where.id) {
          state.user = null;
          return { count: 1 };
        }
        return { count: 0 };
      }),
    },
    session: {
      findUnique: vi.fn(
        async ({ where }: { where: { tokenHash: string } }) => {
          const sess = state.sessions.find(
            (s) => s.tokenHash === where.tokenHash
          );
          if (!sess || !state.user) return null;
          return { ...sess, user: { ...state.user } };
        }
      ),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async ({ where }: { where: { id: string } }) => {
        state.sessions = state.sessions.filter((s) => s.id !== where.id);
      }),
      deleteMany: vi.fn(async ({ where }: { where: { userId?: string } }) => {
        const before = state.sessions.length;
        state.sessions = state.sessions.filter(
          (s) => s.userId !== where.userId
        );
        return { count: before - state.sessions.length };
      }),
    },
    uploadedImage: {
      findMany: vi.fn(async () =>
        state.images.map((i) => ({ storageKey: i.storageKey }))
      ),
      deleteMany: vi.fn(async () => {
        const count = state.images.length;
        state.images = [];
        return { count };
      }),
    },
    generationJob: {
      findMany: vi.fn(async () => state.jobs.map((j) => ({ id: j.id }))),
      deleteMany: vi.fn(async () => {
        const count = state.jobs.length;
        state.jobs = [];
        return { count };
      }),
    },
    project: {
      findMany: vi.fn(async () =>
        state.projects.map((p) => ({
          model3D: {
            glbStorageKey: p.glbStorageKey,
            objStorageKey: null,
            stlStorageKey: null,
          },
          papercraftDocument: {
            pdfStorageKey: p.papercraftPdfKey,
            sheets: [{ previewSvgStorageKey: "private/projects/u-1/p-1/sheet1.svg" }],
          },
          assemblyGuide: {
            pdfStorageKey: p.assemblyPdfKey,
            steps: [{ diagramSvgStorageKey: "private/projects/u-1/p-1/step1.svg" }],
          },
        }))
      ),
      deleteMany: vi.fn(async () => {
        const count = state.projects.length;
        state.projects = [];
        return { count };
      }),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
  };
  return db;
}

function makeMockStorage(options: { failOnPrefix?: string } = {}): {
  storage: StoragePort;
  deletedKeys: string[];
  deletedPrefixes: string[];
} {
  const deletedKeys: string[] = [];
  const deletedPrefixes: string[] = [];

  const storage: StoragePort = {
    backend: "r2",
    putPrivateObject: vi.fn(),
    getPrivateObject: vi.fn(),
    getSignedDownloadUrl: vi.fn(),
    deletePrivateObject: vi.fn(async (key: string) => {
      deletedKeys.push(key);
    }),
    deleteObjectsByPrefix: vi.fn(async (prefix: string) => {
      if (options.failOnPrefix && prefix === options.failOnPrefix) {
        throw new ServiceUnavailableError("Simulated R2 503 outage", true);
      }
      deletedPrefixes.push(prefix);
      return { deletedCount: 1 };
    }),
  };

  return { storage, deletedKeys, deletedPrefixes };
}

let cachedPasswordHash = "";

beforeAll(async () => {
  vi.stubEnv(
    "DATABASE_URL",
    "postgresql://kami_user:pw@localhost:5432/kami_studio?schema=public"
  );
  resetServerEnvCacheForTests();
  cachedPasswordHash = await hashPassword("correct-password-123");
});

beforeEach(() => {
  clearRateLimitBucketsForTests();
});

function buildSampleState(overrides: Partial<InMemoryAccountState["user"]> = {}): {
  state: InMemoryAccountState;
  rawToken: string;
} {
  const rawToken = "active-session-token-123";
  const now = new Date();
  const state: InMemoryAccountState = {
    user: {
      id: "u-1",
      email: "kamil@test.local",
      name: "Kamil",
      avatarUrl: null,
      role: "USER",
      status: "ACTIVE",
      emailVerified: true,
      passwordHash: cachedPasswordHash,
      themePreference: "SYSTEM",
      notifyInApp: true,
      notifyEmail: true,
      notifyBrowser: false,
      ...overrides,
    },
    sessions: [
      {
        id: "s-1",
        userId: "u-1",
        tokenHash: hashSessionToken(rawToken),
        createdAt: new Date(now.getTime() - 2 * 60 * 1000), // 2 min ago
        expiresAt: new Date(now.getTime() + 3_600_000),
      },
    ],
    images: [
      {
        id: "img-1",
        ownerUserId: "u-1",
        storageKey: "private/uploads/u-1/j-1/original.png",
      },
    ],
    jobs: [{ id: "j-1", userId: "u-1" }],
    projects: [
      {
        id: "p-1",
        userId: "u-1",
        glbStorageKey: "private/projects/u-1/p-1/model.glb",
        papercraftPdfKey: "private/projects/u-1/p-1/papercraft-sheets-a4.pdf",
        assemblyPdfKey: "private/projects/u-1/p-1/assembly-guide-a4.pdf",
      },
    ],
  };
  return { state, rawToken };
}

describe("PATCH /api/account/profile", () => {
  it("updates name, themePreference, and notification flags for authenticated users", async () => {
    const { state, rawToken } = buildSampleState();
    const db = createStatefulAccountMockDb(state);
    getDbClientMock.mockReturnValue(db);

    const { PATCH } = await import("@/app/api/account/profile/route");
    const req = new NextRequest("http://localhost:3000/api/account/profile", {
      method: "PATCH",
      body: JSON.stringify({
        name: "Muhammad Kamil",
        themePreference: "DARK",
        notifyBrowser: true,
      }),
      headers: {
        "content-type": "application/json",
        cookie: `${AUTH_CONSTANTS.USER_SESSION_COOKIE}=${rawToken}`,
      },
    });

    const resp = await PATCH(req);
    const body = await resp.json();
    expect(resp.status).toBe(200);
    expect(body.data.profile).toMatchObject({
      name: "Muhammad Kamil",
      themePreference: "DARK",
      notifyBrowser: true,
      notifyInApp: true,
    });
  });

  it("rejects unauthenticated or empty profile updates", async () => {
    const { state, rawToken } = buildSampleState();
    const db = createStatefulAccountMockDb(state);
    getDbClientMock.mockReturnValue(db);

    const { PATCH } = await import("@/app/api/account/profile/route");
    const unauthResp = await PATCH(
      new NextRequest("http://localhost:3000/api/account/profile", {
        method: "PATCH",
        body: JSON.stringify({ themePreference: "LIGHT" }),
        headers: { "content-type": "application/json" },
      })
    );
    expect(unauthResp.status).toBe(401);

    const emptyResp = await PATCH(
      new NextRequest("http://localhost:3000/api/account/profile", {
        method: "PATCH",
        body: JSON.stringify({}),
        headers: {
          "content-type": "application/json",
          cookie: `${AUTH_CONSTANTS.USER_SESSION_COOKIE}=${rawToken}`,
        },
      })
    );
    expect(emptyResp.status).toBe(400);
  });
});

describe("Two-Phase Storage-Resilient Account Deletion (§17.2)", () => {
  it("rejects wrong confirmation phrase or wrong password before locking account or touching storage", async () => {
    const { state, rawToken } = buildSampleState();
    const db = createStatefulAccountMockDb(state);
    const { storage, deletedKeys, deletedPrefixes } = makeMockStorage();

    await expect(
      requestAndExecuteAccountDeletion({
        userId: "u-1",
        sessionToken: rawToken,
        confirmation: "delete please",
        password: "correct-password-123",
        db: db as never,
        storage,
      })
    ).rejects.toBeInstanceOf(ValidationError);

    await expect(
      requestAndExecuteAccountDeletion({
        userId: "u-1",
        sessionToken: rawToken,
        confirmation: ACCOUNT_DELETION_CONSTANTS.CONFIRMATION_PHRASE,
        password: "wrong-password",
        db: db as never,
        storage,
      })
    ).rejects.toBeInstanceOf(InvalidCredentialsError);

    expect(state.user?.status).toBe("ACTIVE");
    expect(state.sessions).toHaveLength(1);
    expect(deletedKeys).toHaveLength(0);
    expect(deletedPrefixes).toHaveLength(0);
  });

  it("enforces fresh <= 15-minute session re-verification for Google-only (passwordless) accounts", async () => {
    const { state, rawToken } = buildSampleState({ passwordHash: null });
    // Age the session to 20 minutes (> 15 min limit)
    state.sessions[0].createdAt = new Date(Date.now() - 20 * 60 * 1000);
    const db = createStatefulAccountMockDb(state);
    const { storage } = makeMockStorage();

    await expect(
      requestAndExecuteAccountDeletion({
        userId: "u-1",
        sessionToken: rawToken,
        confirmation: ACCOUNT_DELETION_CONSTANTS.CONFIRMATION_PHRASE,
        db: db as never,
        storage,
      })
    ).rejects.toBeInstanceOf(UnauthorizedError);
    expect(state.user?.status).toBe("ACTIVE");

    // Fresh Google session (2 min old) succeeds
    state.sessions[0].createdAt = new Date(Date.now() - 2 * 60 * 1000);
    const res = await requestAndExecuteAccountDeletion({
      userId: "u-1",
      sessionToken: rawToken,
      confirmation: ACCOUNT_DELETION_CONSTANTS.CONFIRMATION_PHRASE,
      db: db as never,
      storage,
    });
    expect(res.deleted).toBe(true);
    expect(state.user).toBeNull();
  });

  it("handles mid-purge R2 outage safely: locks account in PENDING_DELETION, revokes sessions, preserves DB asset keys, and finishes cleanly on idempotent retry", async () => {
    const { state, rawToken } = buildSampleState();
    const db = createStatefulAccountMockDb(state);
    getDbClientMock.mockReturnValue(db);

    // Simulate R2 throwing 503 partway through prefix deletion
    const failing = makeMockStorage({
      failOnPrefix: "private/projects/u-1/",
    });
    createStorageServiceMock.mockReturnValue(failing.storage);

    const { DELETE } = await import("@/app/api/account/delete/route");
    const delResp = (await DELETE(
      new NextRequest("http://localhost:3000/api/account/delete", {
        method: "DELETE",
        body: JSON.stringify({
          confirmation: ACCOUNT_DELETION_CONSTANTS.CONFIRMATION_PHRASE,
          password: "correct-password-123",
        }),
        headers: {
          "content-type": "application/json",
          cookie: `${AUTH_CONSTANTS.USER_SESSION_COOKIE}=${rawToken}`,
        },
      })
    )) as NextResponse;

    // 1. Returns retryable 503 and clears browser session cookie immediately
    expect(delResp.status).toBe(503);
    expect(
      delResp.cookies.get(AUTH_CONSTANTS.USER_SESSION_COOKIE)?.maxAge
    ).toBe(0);

    // 2. Account is NEVER left ACTIVE with half-deleted files:
    //    it is locked in PENDING_DELETION with 0 active sessions
    expect(state.user?.status).toBe("PENDING_DELETION");
    expect(state.sessions).toHaveLength(0);

    // 3. DB asset records were NOT deleted prematurely (zero orphaned R2 keys)
    expect(state.projects).toHaveLength(1);
    expect(state.images).toHaveLength(1);
    expect(state.jobs).toHaveLength(1);

    // 4. Retrying once R2 recovers finishes storage purge + hard DB deletion idempotently
    const healthy = makeMockStorage();
    const retryOne = await retryPendingAccountDeletions({
      db: db as never,
      storage: healthy.storage,
    });
    expect(retryOne).toEqual({
      attempted: 1,
      completedUserIds: ["u-1"],
      failedUserIds: [],
    });
    expect(healthy.deletedKeys).toEqual(
      expect.arrayContaining([
        "private/uploads/u-1/j-1/original.png",
        "private/projects/u-1/p-1/model.glb",
        "private/projects/u-1/p-1/papercraft-sheets-a4.pdf",
        "private/projects/u-1/p-1/assembly-guide-a4.pdf",
        "private/projects/u-1/p-1/sheet1.svg",
        "private/projects/u-1/p-1/step1.svg",
      ])
    );
    expect(healthy.deletedPrefixes).toEqual(
      expect.arrayContaining([
        "private/uploads/u-1/",
        "private/projects/u-1/",
        "private/jobs/j-1/",
      ])
    );
    expect(state.user).toBeNull();
    expect(state.projects).toHaveLength(0);
    expect(state.images).toHaveLength(0);
    expect(state.jobs).toHaveLength(0);

    // Second retry is a clean no-op
    const retryTwo = await retryPendingAccountDeletions({
      db: db as never,
      storage: healthy.storage,
    });
    expect(retryTwo.attempted).toBe(0);
  });
});
