import type { NotificationType } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashSessionToken } from "@/server/auth/tokens";
import { AUTH_CONSTANTS } from "@/server/config/constants";
import { parseServerEnv, resetServerEnvCacheForTests } from "@/server/config/env";
import type { GenerationJobView } from "@/server/jobs/job-service";
import {
  RESEND_EMAILS_ENDPOINT,
  dispatchTerminalJobNotifications,
  type NotificationView,
} from "@/server/notifications/notification-service";

const { getDbClientMock } = vi.hoisted(() => ({ getDbClientMock: vi.fn() }));
vi.mock("@/server/db/client", () => ({ getDbClient: getDbClientMock }));

const USER_1_TOKEN = "notif-user-1-token";
const USER_2_TOKEN = "notif-user-2-token";
const NOTIF_ID_1 = "44444444-4444-4444-8444-444444444444";
const JOB_ID_1 = "55555555-5555-4555-8555-555555555555";

function makeSampleJobView(
  overrides: Partial<GenerationJobView> = {}
): GenerationJobView {
  const now = new Date("2026-12-17T06:00:00Z");
  return {
    id: JOB_ID_1,
    userId: "u-1",
    guestSessionId: null,
    uploadedImageId: "66666666-6666-4666-8666-666666666666",
    qualityLevel: "STANDARD",
    status: "COMPLETED",
    currentStage: 9,
    isRetryEligible: false,
    retryCount: 0,
    errorCode: null,
    userFacingError: null,
    checkpoint: { stages: {}, lastCompletedStage: 9 },
    totalCostUsd: "0.000000",
    startedAt: now,
    completedAt: now,
    createdAt: now,
    updatedAt: now,
    stages: [],
    ...overrides,
  };
}

function createNotificationsMockDb(prefs: {
  notifyInApp?: boolean;
  notifyEmail?: boolean;
  notifyBrowser?: boolean;
} = {}) {
  const future = new Date(Date.now() + 3_600_000);
  const notifications: NotificationView[] = [];
  let seq = 0;

  const user1 = {
    id: "u-1",
    email: "kamil@test.local",
    name: "Kamil",
    role: "USER" as const,
    status: "ACTIVE" as const,
    emailVerified: true,
    notifyInApp: prefs.notifyInApp ?? true,
    notifyEmail: prefs.notifyEmail ?? true,
    notifyBrowser: prefs.notifyBrowser ?? false,
  };

  const user2 = {
    id: "u-2",
    email: "other@test.local",
    name: "Other",
    role: "USER" as const,
    status: "ACTIVE" as const,
    emailVerified: true,
    notifyInApp: true,
    notifyEmail: false,
    notifyBrowser: false,
  };

  const db = {
    notifications,
    user1,
    $executeRaw: vi.fn(async () => 1),
    session: {
      findUnique: vi.fn(async ({ where }: { where: { tokenHash: string } }) => {
        if (where.tokenHash === hashSessionToken(USER_1_TOKEN)) {
          return { id: "s-1", expiresAt: future, user: user1 };
        }
        if (where.tokenHash === hashSessionToken(USER_2_TOKEN)) {
          return { id: "s-2", expiresAt: future, user: user2 };
        }
        return null;
      }),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    },
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
        if (where.id === "u-1") return { ...user1 };
        if (where.id === "u-2") return { ...user2 };
        return null;
      }),
    },
    notification: {
      findFirst: vi.fn(
        async ({
          where,
        }: {
          where: { userId: string; jobId: string; type: NotificationType };
        }) =>
          [...notifications]
            .reverse()
            .find(
              (n) =>
                n.userId === where.userId &&
                n.jobId === where.jobId &&
                n.type === where.type
            ) ?? null
      ),
      create: vi.fn(
        async ({
          data,
        }: {
          data: {
            userId: string;
            jobId?: string | null;
            type: NotificationType;
            title: string;
            message: string;
          };
        }) => {
          seq += 1;
          const row: NotificationView = {
            id: seq === 1 ? NOTIF_ID_1 : `44444444-4444-4444-8444-44444444444${seq}`,
            userId: data.userId,
            jobId: data.jobId ?? null,
            type: data.type,
            title: data.title,
            message: data.message,
            readAt: null,
            emailSentAt: null,
            createdAt: new Date(Date.now() + seq * 1000),
          };
          notifications.push(row);
          return { ...row };
        }
      ),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Partial<NotificationView>;
        }) => {
          const target = notifications.find((n) => n.id === where.id);
          if (!target) throw new Error("Notification missing");
          Object.assign(target, data);
          return { ...target };
        }
      ),
      findUnique: vi.fn(
        async ({ where }: { where: { id: string } }) =>
          notifications.find((n) => n.id === where.id) ?? null
      ),
      findMany: vi.fn(
        async ({
          where,
          skip,
          take,
        }: {
          where: { userId: string; readAt?: null };
          skip: number;
          take: number;
        }) =>
          [...notifications]
            .filter(
              (n) =>
                n.userId === where.userId &&
                (where.readAt === undefined || n.readAt === null)
            )
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
            .slice(skip, skip + take)
      ),
      count: vi.fn(
        async ({ where }: { where: { userId: string; readAt?: null } }) =>
          notifications.filter(
            (n) =>
              n.userId === where.userId &&
              (where.readAt === undefined || n.readAt === null)
          ).length
      ),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
  };

  getDbClientMock.mockReturnValue(db);
  return db;
}

beforeEach(() => {
  vi.stubEnv(
    "DATABASE_URL",
    "postgresql://kami_user:pw@localhost:5432/kami_studio?schema=public"
  );
  resetServerEnvCacheForTests();
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetServerEnvCacheForTests();
});

describe("Multi-Channel Notification Dispatch Service (§15.1)", () => {
  it("dispatches in-app, Resend email, and browser eligibility on COMPLETED jobs, and deduplicates repeat calls", async () => {
    const db = createNotificationsMockDb({
      notifyInApp: true,
      notifyEmail: true,
      notifyBrowser: true,
    });
    const envWithResend = parseServerEnv({
      NODE_ENV: "development",
      DATABASE_URL: "postgresql://u:p@localhost:5432/kami",
      RESEND_API_KEY: "re_test_secret_key",
      EMAIL_FROM: "notifications@kami.studio",
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ id: "em_1" }), { status: 200 }));

    const job = makeSampleJobView({ status: "COMPLETED" });
    const first = await dispatchTerminalJobNotifications({
      job,
      terminalStatus: "COMPLETED",
      db: db as never,
      env: envWithResend,
      fetchImpl: fetchMock as never,
    });

    expect(first.inAppNotification).not.toBeNull();
    expect(first.inAppNotification?.type).toBe("GENERATION_COMPLETED");
    expect(first.inAppNotification?.emailSentAt).toBeInstanceOf(Date);
    expect(first.emailSent).toBe(true);
    expect(first.browserNotification).toMatchObject({
      eligible: true,
      title: "3D Papercraft Model Ready",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(RESEND_EMAILS_ENDPOINT);

    // Duplicate terminal hook call does NOT insert a second row or send a second email
    const duplicate = await dispatchTerminalJobNotifications({
      job,
      terminalStatus: "COMPLETED",
      db: db as never,
      env: envWithResend,
      fetchImpl: fetchMock as never,
    });
    expect(duplicate.inAppNotification?.id).toBe(first.inAppNotification?.id);
    expect(db.notifications).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("strictly respects disabled user channel preferences, guest jobs, and survives email provider 500 outages without throwing", async () => {
    const dbOptOut = createNotificationsMockDb({
      notifyInApp: false,
      notifyEmail: false,
      notifyBrowser: false,
    });
    const envWithResend = parseServerEnv({
      NODE_ENV: "development",
      DATABASE_URL: "postgresql://u:p@localhost:5432/kami",
      RESEND_API_KEY: "re_test_secret_key",
    });
    const fetchMock = vi.fn();

    const optOutRes = await dispatchTerminalJobNotifications({
      job: makeSampleJobView({ status: "FAILED", userFacingError: "Timed out" }),
      terminalStatus: "FAILED",
      db: dbOptOut as never,
      env: envWithResend,
      fetchImpl: fetchMock as never,
    });
    expect(optOutRes).toEqual({
      inAppNotification: null,
      emailSent: false,
      browserNotification: { eligible: false },
    });
    expect(dbOptOut.notifications).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();

    // Guest job (userId === null) -> no notification
    const guestRes = await dispatchTerminalJobNotifications({
      job: makeSampleJobView({ userId: null, guestSessionId: "g-1" }),
      terminalStatus: "COMPLETED",
      db: dbOptOut as never,
      env: envWithResend,
      fetchImpl: fetchMock as never,
    });
    expect(guestRes.inAppNotification).toBeNull();

    // Resend 503 outage -> still persists in-app notification cleanly without throwing
    const dbEmailDown = createNotificationsMockDb({
      notifyInApp: true,
      notifyEmail: true,
      notifyBrowser: false,
    });
    const failingFetch = vi
      .fn()
      .mockResolvedValue(new Response("Resend outage", { status: 503 }));

    const downRes = await dispatchTerminalJobNotifications({
      job: makeSampleJobView({
        status: "FAILED",
        isRetryEligible: true,
        userFacingError: "Worker busy.",
      }),
      terminalStatus: "FAILED",
      db: dbEmailDown as never,
      env: envWithResend,
      fetchImpl: failingFetch as never,
    });
    expect(downRes.inAppNotification?.type).toBe("GENERATION_FAILED");
    expect(downRes.inAppNotification?.message).toContain("safely retry");
    expect(downRes.emailSent).toBe(false);
    expect(downRes.inAppNotification?.emailSentAt).toBeNull();
  });
});

describe("Notification API Routes (GET /api/notifications & PATCH /api/notifications/[id]/read)", () => {
  it("lists paginated notifications + unread counts, marks owned notification as read, and blocks intruders with 403", async () => {
    const db = createNotificationsMockDb({
      notifyInApp: true,
      notifyEmail: false,
      notifyBrowser: true,
    });

    await dispatchTerminalJobNotifications({
      job: makeSampleJobView({ status: "COMPLETED" }),
      terminalStatus: "COMPLETED",
      db: db as never,
    });

    const { GET } = await import("@/app/api/notifications/route");
    const { PATCH } = await import("@/app/api/notifications/[id]/read/route");

    // 1. Anonymous GET -> 401
    const anonResp = await GET(
      new NextRequest("http://localhost:3000/api/notifications")
    );
    expect(anonResp.status).toBe(401);

    // 2. Owner GET -> 1 unread notification + browserNotifyEnabled: true
    const listResp = await GET(
      new NextRequest("http://localhost:3000/api/notifications?unreadOnly=true", {
        headers: {
          cookie: `${AUTH_CONSTANTS.USER_SESSION_COOKIE}=${USER_1_TOKEN}`,
        },
      })
    );
    const listBody = await listResp.json();
    expect(listResp.status).toBe(200);
    expect(listBody.data.unreadCount).toBe(1);
    expect(listBody.data.browserNotifyEnabled).toBe(true);
    expect(listBody.data.items).toHaveLength(1);

    // 3. Other user attempting to mark User 1's notification read -> 403 FORBIDDEN
    const intruderPatch = await PATCH(
      new NextRequest(
        `http://localhost:3000/api/notifications/${NOTIF_ID_1}/read`,
        {
          method: "PATCH",
          headers: {
            cookie: `${AUTH_CONSTANTS.USER_SESSION_COOKIE}=${USER_2_TOKEN}`,
          },
        }
      ),
      { params: { id: NOTIF_ID_1 } }
    );
    expect(intruderPatch.status).toBe(403);

    // 4. Owner marks notification as read -> readAt set & unreadCount drops to 0
    const ownerPatch = await PATCH(
      new NextRequest(
        `http://localhost:3000/api/notifications/${NOTIF_ID_1}/read`,
        {
          method: "PATCH",
          headers: {
            cookie: `${AUTH_CONSTANTS.USER_SESSION_COOKIE}=${USER_1_TOKEN}`,
          },
        }
      ),
      { params: { id: NOTIF_ID_1 } }
    );
    const patchBody = await ownerPatch.json();
    expect(ownerPatch.status).toBe(200);
    expect(patchBody.data.notification.readAt).toBeTruthy();

    const afterList = await GET(
      new NextRequest("http://localhost:3000/api/notifications?unreadOnly=true", {
        headers: {
          cookie: `${AUTH_CONSTANTS.USER_SESSION_COOKIE}=${USER_1_TOKEN}`,
        },
      })
    );
    const afterBody = await afterList.json();
    expect(afterBody.data.unreadCount).toBe(0);
    expect(afterBody.data.items).toHaveLength(0);
  });
});
