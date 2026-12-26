import { describe, expect, it, vi } from "vitest";
import { parseServerEnv } from "@/server/config/env";
import { renderBrandedEmail } from "@/server/notifications/email-templates";
import { sendTransactionalNotificationEmail } from "@/server/notifications/notification-service";

describe("Branded email templates & Resend sender", () => {
  it("renders responsive branded HTML with #252525/#D0F701/#F5F5F5/#929292 and escapes HTML", () => {
    const html = renderBrandedEmail({
      badge: "Welcome",
      title: "Hello <script>alert(1)</script>",
      body: "Line one\nLine two & more",
      ctaLabel: "Open Studio",
      ctaUrl: "https://example.com/dashboard",
    });
    expect(html).toContain("#252525");
    expect(html).toContain("#d0f701");
    expect(html).toContain("#f5f5f5");
    expect(html).toContain("#929292");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("https://example.com/dashboard");
  });

  it("drops unsafe javascript: CTA URLs", () => {
    const html = renderBrandedEmail({
      title: "Test",
      body: "Body",
      ctaLabel: "Click",
      ctaUrl: "javascript:alert(1)",
    });
    expect(html).not.toContain("javascript:");
  });

  it("sends HTML + text via Resend using free-tier onboarding fallback and never throws on HTTP 500", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response("{}", { status: 200 }));
    const env = parseServerEnv({
      NODE_ENV: "test",
      APP_URL: "https://example.com",
      DATABASE_URL: "postgresql://u:p@localhost:5432/db",
      RESEND_API_KEY: "re_test_123",
      EMAIL_FROM: "noreply@example.com",
    });

    const ok = await sendTransactionalNotificationEmail({
      to: "user@example.com",
      subject: "Model Ready",
      text: "Your model is ready.",
      env,
      fetchImpl: fetchMock,
    });
    expect(ok).toBe(true);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.from).toBe("Kami Studio <onboarding@resend.dev>");
    expect(body.html).toContain("#d0f701");
    expect(body.text).toBe("Your model is ready.");

    const failFetch = vi.fn(async () => new Response("err", { status: 500 }));
    const failed = await sendTransactionalNotificationEmail({
      to: "user@example.com",
      subject: "Model Ready",
      text: "Your model is ready.",
      env,
      fetchImpl: failFetch,
    });
    expect(failed).toBe(false);
  });
});
