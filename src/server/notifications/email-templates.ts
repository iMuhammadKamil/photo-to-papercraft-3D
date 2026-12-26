/**
 * Responsive, table-safe branded HTML email renderer for Kami 3D Papercraft Studio.
 * Palette: Black #252525, Lime #D0F701, Off-white #F5F5F5, Grey #929292.
 */

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface BrandedEmailInput {
  badge?: string;
  title: string;
  body: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
}

export function renderBrandedEmail(input: BrandedEmailInput): string {
  const badge = escapeHtml(input.badge ?? "Kami 3D Papercraft Studio");
  const title = escapeHtml(input.title);
  const paragraphs = input.body
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(
      (line) =>
        `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#252525;">${escapeHtml(line)}</p>`
    )
    .join("");

  const safeCtaUrl =
    input.ctaUrl && /^https?:\/\//i.test(input.ctaUrl)
      ? escapeHtml(input.ctaUrl)
      : null;

  const ctaBlock =
    safeCtaUrl && input.ctaLabel
      ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 8px;">
          <tr>
            <td style="background:#d0f701;border-radius:10px;">
              <a href="${safeCtaUrl}" style="display:inline-block;padding:12px 22px;font-size:14px;font-weight:700;color:#252525;text-decoration:none;">
                ${escapeHtml(input.ctaLabel)}
              </a>
            </td>
          </tr>
        </table>`
      : "";

  const footer = escapeHtml(
    input.footerNote ??
      "You received this transactional email from Kami 3D Papercraft Studio."
  );

  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#f5f5f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#252525;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #dcdcdc;border-radius:16px;overflow:hidden;">
    <tr>
      <td style="background:#252525;padding:22px 28px;">
        <span style="display:inline-block;background:#d0f701;color:#252525;font-size:11px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;padding:4px 10px;border-radius:999px;">
          ${badge}
        </span>
        <h1 style="margin:14px 0 0;font-size:22px;line-height:1.25;font-weight:800;color:#f5f5f5;">
          ${title}
        </h1>
      </td>
    </tr>
    <tr>
      <td style="padding:26px 28px;">
        ${paragraphs}
        ${ctaBlock}
      </td>
    </tr>
    <tr>
      <td style="background:#f5f5f5;border-top:1px solid #e5e5e5;padding:16px 28px;font-size:12px;line-height:1.5;color:#929292;">
        ${footer}
      </td>
    </tr>
  </table>
</body>
</html>`;
}
