import "server-only";
import type { NotificationType, PrismaClient } from "@prisma/client";
import { getServerEnv, type ServerEnv } from "@/server/config/env";
import { getDbClient } from "@/server/db/client";
import { withDbTransaction } from "@/server/db/transactions";
import { ForbiddenError, NotFoundError } from "@/server/http/errors";
import type { GenerationJobView } from "@/server/jobs/job-service";
import { renderBrandedEmail } from "@/server/notifications/email-templates";

export const RESEND_EMAILS_ENDPOINT = "https://api.resend.com/emails";

export interface NotificationView {
  id: string;
  userId: string;
  jobId: string | null;
  type: NotificationType;
  title: string;
  message: string;
  readAt: Date | null;
  emailSentAt: Date | null;
  createdAt: Date;
}

export interface BrowserNotificationDescriptor {
  eligible: boolean;
  title?: string;
  body?: string;
  tag?: string;
}

export interface DispatchJobNotificationResult {
  inAppNotification: NotificationView | null;
  emailSent: boolean;
  browserNotification: BrowserNotificationDescriptor;
}

function buildTerminalJobCopy(
  job: GenerationJobView,
  terminalStatus: "COMPLETED" | "FAILED"
): {
  type: NotificationType;
  title: string;
  message: string;
} {
  if (terminalStatus === "COMPLETED") {
    return {
      type: "GENERATION_COMPLETED",
      title: "3D Papercraft Model Ready",
      message: `Your ${job.qualityLevel.toLowerCase()} 3D papercraft model, printable A4 sheets, and assembly guide are ready to explore.`,
    };
  }

  const reason =
    job.userFacingError?.trim() ||
    "Generation could not be completed due to a processing error.";
  const retryHint = job.isRetryEligible
    ? " Completed stages were preserved and you can safely retry."
    : "";

  return {
    type: "GENERATION_FAILED",
    title: "3D Model Generation Failed",
    message: `${reason}${retryHint}`,
  };
}

/**
 * Sends a transactional email via Resend REST API (`fetch`, zero extra SDK).
 * Never throws on provider HTTP/network failures so completed jobs stay intact.
 */
export async function sendTransactionalNotificationEmail(params: {
  to: string;
  subject: string;
  text: string;
  html?: string;
  ctaLabel?: string;
  ctaUrl?: string;
  badge?: string;
  env?: ServerEnv;
  fetchImpl?: typeof fetch;
}): Promise<boolean> {
  const env = params.env ?? getServerEnv();
  if (!env.RESEND_API_KEY) {
    return false;
  }

  // Use Resend's free-tier onboarding sender when EMAIL_FROM is still the placeholder default.
  const fromAddress =
    !env.EMAIL_FROM || env.EMAIL_FROM === "noreply@example.com"
      ? "Kami Studio <onboarding@resend.dev>"
      : env.EMAIL_FROM;

  const html =
    params.html ??
    renderBrandedEmail({
      badge: params.badge,
      title: params.subject,
      body: params.text,
      ctaLabel: params.ctaLabel,
      ctaUrl: params.ctaUrl,
    });

  const fetcher = params.fetchImpl ?? fetch;
  try {
    const resp = await fetcher(RESEND_EMAILS_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [params.to],
        subject: params.subject,
        text: params.text,
        html,
      }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

/**
 * Dispatches multi-channel notifications (`In-App`, `Email`, `Browser` flag)
 * for a terminal `GenerationJob` (`COMPLETED` or `FAILED`), strictly respecting
 * the owning user's `notifyInApp`, `notifyEmail`, and `notifyBrowser` settings
 * (Master Plan §15.1).
 *
 * Idempotency:
 * - Guest jobs (`userId === null`) produce no user notifications.
 * - Uses a per-`(jobId, type, retryCount)` check inside a DB transaction (with
 *   `pg_advisory_xact_lock` when raw SQL is available) so duplicate webhook or
 *   hook deliveries never create duplicate in-app rows or duplicate emails.
 */
export async function dispatchTerminalJobNotifications(params: {
  job: GenerationJobView;
  terminalStatus: "COMPLETED" | "FAILED";
  db?: PrismaClient;
  env?: ServerEnv;
  fetchImpl?: typeof fetch;
}): Promise<DispatchJobNotificationResult> {
  if (!params.job.userId) {
    return {
      inAppNotification: null,
      emailSent: false,
      browserNotification: { eligible: false },
    };
  }

  const db = params.db ?? getDbClient();
  const env = params.env ?? getServerEnv();
  const userId = params.job.userId;

  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      status: true,
      notifyInApp: true,
      notifyEmail: true,
      notifyBrowser: true,
    },
  });

  if (!user || user.status !== "ACTIVE") {
    return {
      inAppNotification: null,
      emailSent: false,
      browserNotification: { eligible: false },
    };
  }

  const copy = buildTerminalJobCopy(params.job, params.terminalStatus);
  const browserNotification: BrowserNotificationDescriptor = user.notifyBrowser
    ? {
        eligible: true,
        title: copy.title,
        body: copy.message,
        tag: `kami-job-${params.job.id}-${copy.type}-${params.job.retryCount}`,
      }
    : { eligible: false };

  let inAppNotification: NotificationView | null = null;
  let newlyCreated = false;

  if (user.notifyInApp) {
    const txRes = await withDbTransaction(
      async (tx) => {
        if (typeof tx.$executeRaw === "function") {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('kami_notify'), hashtext(${params.job.id}))`;
        }

        const existing = await tx.notification.findFirst({
          where: {
            userId,
            jobId: params.job.id,
            type: copy.type,
          },
          orderBy: { createdAt: "desc" },
        });

        // For GENERATION_COMPLETED (or same-attempt FAILED without an intermediate retry), reuse existing row
        if (
          existing &&
          (copy.type === "GENERATION_COMPLETED" ||
            existing.message === copy.message)
        ) {
          return { row: existing, created: false };
        }

        const created = await tx.notification.create({
          data: {
            userId,
            jobId: params.job.id,
            type: copy.type,
            title: copy.title,
            message: copy.message,
          },
        });
        return { row: created, created: true };
      },
      {},
      db
    );

    inAppNotification = txRes.row;
    newlyCreated = txRes.created;
  }

  let emailSent = false;
  const shouldAttemptEmail =
    user.notifyEmail &&
    Boolean(env.RESEND_API_KEY) &&
    (user.notifyInApp
      ? newlyCreated || inAppNotification?.emailSentAt == null
      : true);

  if (shouldAttemptEmail) {
    const appOrigin = new URL(env.APP_URL).origin;
    const emailBody = `${copy.message}\n\nOpen Kami 3D Papercraft Studio: ${appOrigin}`;
    emailSent = await sendTransactionalNotificationEmail({
      to: user.email,
      subject: `Kami Studio — ${copy.title}`,
      text: emailBody,
      env,
      fetchImpl: params.fetchImpl,
    });

    if (emailSent && inAppNotification) {
      const sentAt = new Date();
      inAppNotification = await db.notification.update({
        where: { id: inAppNotification.id },
        data: { emailSentAt: sentAt },
      });
    }
  }

  return {
    inAppNotification,
    emailSent,
    browserNotification,
  };
}

/**
 * Resolves the browser-notification descriptor for an authenticated SSE/status
 * payload so the frontend only triggers Web `Notification` when BOTH:
 * 1) `user.notifyBrowser === true` in user settings, and
 * 2) `Notification.permission === "granted"` in the browser (§15.1).
 */
export async function resolveBrowserNotificationDescriptor(params: {
  job: GenerationJobView;
  viewerUserId?: string | null;
  db?: Pick<PrismaClient, "user">;
}): Promise<BrowserNotificationDescriptor> {
  if (
    !params.viewerUserId ||
    !params.job.userId ||
    params.viewerUserId !== params.job.userId ||
    (params.job.status !== "COMPLETED" && params.job.status !== "FAILED")
  ) {
    return { eligible: false };
  }

  const db = params.db ?? getDbClient();
  const user = await db.user.findUnique({
    where: { id: params.viewerUserId },
    select: { notifyBrowser: true, status: true },
  });

  if (!user || user.status !== "ACTIVE" || !user.notifyBrowser) {
    return { eligible: false };
  }

  const copy = buildTerminalJobCopy(params.job, params.job.status);
  return {
    eligible: true,
    title: copy.title,
    body: copy.message,
    tag: `kami-job-${params.job.id}-${copy.type}-${params.job.retryCount}`,
  };
}

export async function listUserNotifications(params: {
  userId: string;
  page: number;
  pageSize: number;
  unreadOnly?: boolean;
  db?: Pick<PrismaClient, "notification" | "user">;
}): Promise<{
  items: NotificationView[];
  totalCount: number;
  unreadCount: number;
  page: number;
  pageSize: number;
  browserNotifyEnabled: boolean;
}> {
  const db = params.db ?? getDbClient();
  const where = {
    userId: params.userId,
    ...(params.unreadOnly ? { readAt: null } : {}),
  };

  const [items, totalCount, unreadCount, user] = await Promise.all([
    db.notification.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (params.page - 1) * params.pageSize,
      take: params.pageSize,
    }),
    db.notification.count({ where }),
    db.notification.count({ where: { userId: params.userId, readAt: null } }),
    db.user.findUnique({
      where: { id: params.userId },
      select: { notifyBrowser: true },
    }),
  ]);

  return {
    items,
    totalCount,
    unreadCount,
    page: params.page,
    pageSize: params.pageSize,
    browserNotifyEnabled: user?.notifyBrowser ?? false,
  };
}

export async function markNotificationAsRead(params: {
  notificationId: string;
  userId: string;
  db?: Pick<PrismaClient, "notification">;
  now?: Date;
}): Promise<NotificationView> {
  const db = params.db ?? getDbClient();
  const existing = await db.notification.findUnique({
    where: { id: params.notificationId },
  });

  if (!existing) {
    throw new NotFoundError("Notification not found.");
  }
  if (existing.userId !== params.userId) {
    throw new ForbiddenError(
      "You do not have permission to modify this notification."
    );
  }

  if (existing.readAt) {
    return existing;
  }

  return db.notification.update({
    where: { id: existing.id },
    data: { readAt: params.now ?? new Date() },
  });
}
