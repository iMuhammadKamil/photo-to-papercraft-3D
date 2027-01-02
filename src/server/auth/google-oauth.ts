import "server-only";
import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { getServerEnv, type ServerEnv } from "@/server/config/env";
import { withDbTransaction } from "@/server/db/transactions";
import {
  ForbiddenError,
  ServiceUnavailableError,
  UnauthorizedError,
  ValidationError,
} from "@/server/http/errors";
import { decryptSecret, encryptSecret } from "@/server/security/crypto";

export const GOOGLE_OAUTH_CONSTANTS = {
  STATE_COOKIE_NAME: "kami_oauth_state",
  STATE_COOKIE_PATH: "/api/auth/google",
  STATE_TTL_MS: 10 * 60 * 1000, // 10 minutes
  AUTHORIZATION_ENDPOINT: "https://accounts.google.com/o/oauth2/v2/auth",
  TOKEN_ENDPOINT: "https://oauth2.googleapis.com/token",
  USERINFO_ENDPOINT: "https://openidconnect.googleapis.com/v1/userinfo",
  PROVIDER_KEY: "google",
} as const;

export interface ResolvedGoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  appOrigin: string;
  stateEncryptionKeyBase64: string;
  tokenEncryptionKeyBase64: string | null;
}

export interface OAuthStateCookiePayload {
  state: string;
  codeVerifier: string;
  returnTo: string;
  issuedAt: number;
}

export interface GoogleTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
}

export interface GoogleUserInfo {
  sub: string;
  email: string;
  email_verified: boolean;
  name?: string;
  picture?: string;
}

function deriveBase64Key32(secret: string): string {
  return crypto
    .createHash("sha256")
    .update(`kami-google-oauth-state:${secret}`)
    .digest("base64");
}

/**
 * Resolves Google OAuth config or fails safely with 503 if credentials or
 * state-signing secrets are missing.
 */
export function resolveGoogleOAuthConfig(
  env: ServerEnv = getServerEnv()
): ResolvedGoogleOAuthConfig {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new ServiceUnavailableError(
      "Google sign-in is not configured on this server.",
      false
    );
  }

  const stateSecret = env.AUTH_SECRET ?? env.SERVER_ENCRYPTION_KEY;
  if (!stateSecret) {
    throw new ServiceUnavailableError(
      "Authentication state signing is not configured on this server.",
      false
    );
  }

  const appOrigin = new URL(env.APP_URL).origin;
  const redirectUri = `${appOrigin}/api/auth/google/callback`;
  const stateEncryptionKeyBase64 = env.AUTH_SECRET
    ? deriveBase64Key32(env.AUTH_SECRET)
    : (env.SERVER_ENCRYPTION_KEY as string);

  return {
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    redirectUri,
    appOrigin,
    stateEncryptionKeyBase64,
    tokenEncryptionKeyBase64: env.SERVER_ENCRYPTION_KEY ?? null,
  };
}

/** Prevents open redirects: allows only single-slash relative paths on the same origin with no control chars. */
export function sanitizeReturnToPath(
  raw?: string | null,
  allowedOrigin: string = "https://foldify.internal"
): string {
  if (!raw) return "/";
  // Reject any ASCII control character (including \t, \r, \n, NUL, DEL) before trimming.
  if (/[\x00-\x1F\x7F]/.test(raw)) {
    return "/";
  }
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\")
  ) {
    return "/";
  }
  try {
    const parsed = new URL(trimmed, allowedOrigin);
    if (parsed.origin !== new URL(allowedOrigin).origin) {
      return "/";
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/";
  }
}

export function computePkceS256Challenge(codeVerifier: string): string {
  return crypto
    .createHash("sha256")
    .update(codeVerifier, "ascii")
    .digest("base64url");
}

export function generateOAuthStateAndPkce(returnTo?: string | null): {
  payload: OAuthStateCookiePayload;
  codeChallenge: string;
} {
  const state = crypto.randomBytes(32).toString("base64url");
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  return {
    payload: {
      state,
      codeVerifier,
      returnTo: sanitizeReturnToPath(returnTo),
      issuedAt: Date.now(),
    },
    codeChallenge: computePkceS256Challenge(codeVerifier),
  };
}

export function sealOAuthStateCookie(
  payload: OAuthStateCookiePayload,
  stateKeyBase64: string
): string {
  return encryptSecret(JSON.stringify(payload), stateKeyBase64);
}

export function verifyAndUnsealOAuthStateCookie(
  encryptedCookie: string | undefined | null,
  returnedState: string | undefined | null,
  stateKeyBase64: string,
  nowMs: number = Date.now()
): OAuthStateCookiePayload {
  if (!encryptedCookie || !returnedState) {
    throw new UnauthorizedError("Invalid or expired OAuth state.");
  }

  let parsed: OAuthStateCookiePayload;
  try {
    parsed = JSON.parse(
      decryptSecret(encryptedCookie, stateKeyBase64)
    ) as OAuthStateCookiePayload;
  } catch {
    throw new UnauthorizedError("Invalid or tampered OAuth state.");
  }

  if (
    typeof parsed?.state !== "string" ||
    typeof parsed?.codeVerifier !== "string" ||
    typeof parsed?.issuedAt !== "number"
  ) {
    throw new UnauthorizedError("Malformed OAuth state payload.");
  }

  if (
    nowMs < parsed.issuedAt - 5_000 ||
    nowMs - parsed.issuedAt > GOOGLE_OAUTH_CONSTANTS.STATE_TTL_MS
  ) {
    throw new UnauthorizedError("OAuth login attempt has expired. Please try again.");
  }

  const expectedBuf = Buffer.from(parsed.state, "utf8");
  const actualBuf = Buffer.from(returnedState, "utf8");
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    throw new UnauthorizedError("OAuth state mismatch.");
  }

  return {
    ...parsed,
    returnTo: sanitizeReturnToPath(parsed.returnTo),
  };
}

export function buildGoogleAuthorizationUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL(GOOGLE_OAUTH_CONSTANTS.AUTHORIZATION_ENDPOINT);
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", params.state);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("prompt", "select_account");
  return url.toString();
}

export function buildOAuthStateCookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: GOOGLE_OAUTH_CONSTANTS.STATE_COOKIE_PATH,
    maxAge: maxAgeSeconds,
  };
}

export async function exchangeGoogleCodeForTokens(params: {
  code: string;
  codeVerifier: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
}): Promise<GoogleTokenResponse> {
  const fetcher = params.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    code: params.code,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    redirect_uri: params.redirectUri,
    grant_type: "authorization_code",
    code_verifier: params.codeVerifier,
  });

  const resp = await fetcher(GOOGLE_OAUTH_CONSTANTS.TOKEN_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: body.toString(),
  });

  if (!resp.ok) {
    throw new UnauthorizedError("Failed to exchange Google authorization code.");
  }

  const data = (await resp.json()) as Partial<GoogleTokenResponse>;
  if (typeof data.access_token !== "string" || data.access_token.length === 0) {
    throw new UnauthorizedError("Google token response did not include an access token.");
  }

  return data as GoogleTokenResponse;
}

export async function fetchVerifiedGoogleUserInfo(
  accessToken: string,
  fetchImpl: typeof fetch = fetch
): Promise<GoogleUserInfo> {
  const resp = await fetchImpl(GOOGLE_OAUTH_CONSTANTS.USERINFO_ENDPOINT, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
  });

  if (!resp.ok) {
    throw new UnauthorizedError("Failed to retrieve Google user profile.");
  }

  const profile = (await resp.json()) as Partial<GoogleUserInfo>;
  if (
    typeof profile.sub !== "string" ||
    profile.sub.trim() === "" ||
    typeof profile.email !== "string" ||
    profile.email.trim() === ""
  ) {
    throw new ValidationError("Google account did not return a valid profile.");
  }

  if (profile.email_verified !== true) {
    throw new ForbiddenError(
      "Your Google account email must be verified to sign in."
    );
  }

  return {
    sub: profile.sub.trim(),
    email: profile.email.trim().toLowerCase(),
    email_verified: true,
    name: typeof profile.name === "string" ? profile.name.trim() : undefined,
    picture:
      typeof profile.picture === "string" ? profile.picture.trim() : undefined,
  };
}

/**
 * Encrypts OAuth tokens with AES-256-GCM. Never persists plaintext tokens:
 * if `tokenEncryptionKeyBase64` (`SERVER_ENCRYPTION_KEY`) is unavailable, fails
 * safely with 503 ServiceUnavailableError before writing anything to the DB.
 */
export function encryptOAuthTokensOrFail(
  tokens: GoogleTokenResponse,
  tokenEncryptionKeyBase64: string | null
): {
  accessTokenEnc: string;
  refreshTokenEnc: string | null;
  expiresAt: Date | null;
} {
  if (!tokenEncryptionKeyBase64) {
    throw new ServiceUnavailableError(
      "Server token encryption key is not configured; refusing to store OAuth credentials.",
      false
    );
  }

  const accessTokenEnc = encryptSecret(
    tokens.access_token,
    tokenEncryptionKeyBase64
  );
  const refreshTokenEnc = tokens.refresh_token
    ? encryptSecret(tokens.refresh_token, tokenEncryptionKeyBase64)
    : null;
  const expiresAt =
    typeof tokens.expires_in === "number" && tokens.expires_in > 0
      ? new Date(Date.now() + tokens.expires_in * 1000)
      : null;

  return { accessTokenEnc, refreshTokenEnc, expiresAt };
}

/**
 * Links or creates an ACTIVE user for a verified Google identity and stores
 * AES-256-GCM encrypted OAuth tokens inside a single database transaction.
 */
export async function upsertGoogleUserAndAccount(params: {
  db: PrismaClient;
  profile: GoogleUserInfo;
  tokens: GoogleTokenResponse;
  tokenEncryptionKeyBase64: string | null;
}): Promise<{ id: string; email: string; name: string | null; role: string }> {
  if (!params.profile.email_verified) {
    throw new ForbiddenError(
      "Your Google account email must be verified to sign in."
    );
  }

  // Encrypt first — fails closed (503) before opening a DB write transaction if key is missing.
  const encrypted = encryptOAuthTokensOrFail(
    params.tokens,
    params.tokenEncryptionKeyBase64
  );

  return withDbTransaction(
    async (tx) => {
      const existingAccount = await tx.authAccount.findUnique({
        where: {
          provider_providerAccountId: {
            provider: GOOGLE_OAUTH_CONSTANTS.PROVIDER_KEY,
            providerAccountId: params.profile.sub,
          },
        },
        include: { user: true },
      });

      if (existingAccount) {
        if (existingAccount.user.status !== "ACTIVE") {
          throw new ForbiddenError("This account is not allowed to sign in.");
        }

        await tx.authAccount.update({
          where: { id: existingAccount.id },
          data: {
            accessTokenEnc: encrypted.accessTokenEnc,
            ...(encrypted.refreshTokenEnc
              ? { refreshTokenEnc: encrypted.refreshTokenEnc }
              : {}),
            expiresAt: encrypted.expiresAt,
          },
        });

        const updatedUser = await tx.user.update({
          where: { id: existingAccount.user.id },
          data: {
            emailVerified: true,
            ...(existingAccount.user.name == null && params.profile.name
              ? { name: params.profile.name }
              : {}),
            ...(existingAccount.user.avatarUrl == null && params.profile.picture
              ? { avatarUrl: params.profile.picture }
              : {}),
          },
          select: { id: true, email: true, name: true, role: true },
        });

        return updatedUser;
      }

      const existingUserByEmail = await tx.user.findUnique({
        where: { email: params.profile.email },
      });

      if (existingUserByEmail) {
        if (existingUserByEmail.status !== "ACTIVE") {
          throw new ForbiddenError("This account is not allowed to sign in.");
        }

        const existingGoogleForUser = await tx.authAccount.findFirst({
          where: {
            userId: existingUserByEmail.id,
            provider: GOOGLE_OAUTH_CONSTANTS.PROVIDER_KEY,
          },
          select: { providerAccountId: true },
        });

        if (
          existingGoogleForUser &&
          existingGoogleForUser.providerAccountId !== params.profile.sub
        ) {
          throw new ForbiddenError(
            "This email is already linked to a different Google account."
          );
        }

        await tx.authAccount.create({
          data: {
            userId: existingUserByEmail.id,
            provider: GOOGLE_OAUTH_CONSTANTS.PROVIDER_KEY,
            providerAccountId: params.profile.sub,
            accessTokenEnc: encrypted.accessTokenEnc,
            refreshTokenEnc: encrypted.refreshTokenEnc,
            expiresAt: encrypted.expiresAt,
          },
        });

        // Security fix (Phase 3): if linking Google to an unverified password account,
        // remove the unverified password so a pre-registered attacker password stops working.
        const shouldClearUnverifiedPassword =
          !existingUserByEmail.emailVerified &&
          Boolean(existingUserByEmail.passwordHash);

        return tx.user.update({
          where: { id: existingUserByEmail.id },
          data: {
            emailVerified: true,
            ...(shouldClearUnverifiedPassword ? { passwordHash: null } : {}),
            ...(existingUserByEmail.name == null && params.profile.name
              ? { name: params.profile.name }
              : {}),
            ...(existingUserByEmail.avatarUrl == null && params.profile.picture
              ? { avatarUrl: params.profile.picture }
              : {}),
          },
          select: { id: true, email: true, name: true, role: true },
        });
      }

      const createdUser = await tx.user.create({
        data: {
          email: params.profile.email,
          emailVerified: true,
          name: params.profile.name ?? null,
          avatarUrl: params.profile.picture ?? null,
          accounts: {
            create: {
              provider: GOOGLE_OAUTH_CONSTANTS.PROVIDER_KEY,
              providerAccountId: params.profile.sub,
              accessTokenEnc: encrypted.accessTokenEnc,
              refreshTokenEnc: encrypted.refreshTokenEnc,
              expiresAt: encrypted.expiresAt,
            },
          },
        },
        select: { id: true, email: true, name: true, role: true },
      });

      return createdUser;
    },
    {},
    params.db
  );
}
