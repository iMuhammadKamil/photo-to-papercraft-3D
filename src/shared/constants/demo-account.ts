/**
 * Public shared demo account constants.
 * Credentials are intentionally public so visitors can inspect Kami 3D
 * Papercraft Studio without creating an account. Server-side guards prevent
 * modifying, elevating, or deleting this account, and all queries remain
 * strictly scoped to the demo user's own `userId`.
 */
export const DEMO_ACCOUNT_EMAIL = "demo@kamistudio.com";
export const DEMO_ACCOUNT_NAME = "Kami Demo Explorer";
export const DEMO_ACCOUNT_PASSWORD =
  process.env.NEXT_PUBLIC_DEMO_USER_PASSWORD?.trim() || "KamiDemo!2026#Paper";

export function isDemoAccountEmail(email?: string | null): boolean {
  return typeof email === "string" && email.trim().toLowerCase() === DEMO_ACCOUNT_EMAIL;
}
