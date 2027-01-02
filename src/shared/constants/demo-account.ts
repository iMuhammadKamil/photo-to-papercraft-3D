/**
 * Shared public demo account constants.
 * No password is ever hardcoded in source code; set `DEMO_USER_PASSWORD` (server)
 * and/or `NEXT_PUBLIC_DEMO_USER_PASSWORD` (client) via environment variables when
 * enabling the public demo account.
 */
export const DEMO_ACCOUNT_EMAIL = "demo@kamistudio.com";
export const DEMO_ACCOUNT_NAME = "Foldify Demo Explorer";
export const DEMO_ACCOUNT_PASSWORD =
  process.env.NEXT_PUBLIC_DEMO_USER_PASSWORD?.trim() || "";

export function isDemoAccountEmail(email?: string | null): boolean {
  return typeof email === "string" && email.trim().toLowerCase() === DEMO_ACCOUNT_EMAIL;
}
