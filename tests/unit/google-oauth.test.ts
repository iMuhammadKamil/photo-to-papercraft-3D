import { NextRequest, type NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTH_CONSTANTS } from "@/server/config/constants";
import { resetServerEnvCacheForTests } from "@/server/config/env";
import {
  GOOGLE_OAUTH_CONSTANTS,
  computePkceS256Challenge,
  encryptOAuthTokensOrFail,
  fetchVerifiedGoogleUserInfo,
  generateOAuthStateAndPkce,
  sanitizeReturnToPath,
  sealOAuthStateCookie,
  upsertGoogleUserAndAccount,
  verifyAndUnsealOAuthStateCookie,
} from "@/server/auth/google-oauth";
import {
  ForbiddenError,
  ServiceUnavailableError,
  UnauthorizedError,
} from "@/server/http/errors";
import { decryptSecret } from "@/server/security/crypto";
import { clearRateLimitBucketsForTests } from "@/server/security/rate-limit";

const { getDbClientMock } = vi.hoisted(() => ({ getDbClientMock: vi.fn() }));
vi.mock("@/server/db/client", () => ({ getDbClient: getDbClientMock }));

const TEST_ENC_KEY = Buffer.alloc(32, 9).toString("base64");
const TEST_STATE_KEY = Buffer.alloc(32, 4).toString("base64");

function stubFullOAuthEnv(overrides: Record<string, string> = {}) {
  vi.stubEnv(
    "DATABASE_URL",
    "postgresql://kami_user:pw@localhost:5432/kami_studio?schema=public"
  );
  vi.stubEnv("APP_URL", "http://localhost:3000");
  vi.stubEnv("AUTH_SECRET", "unit-test-oauth-state-secret-key-1234");
  vi.stubEnv("SERVER_ENCRYPTION_KEY", TEST_ENC_KEY);
  vi.stubEnv("GOOGLE_CLIENT_ID", "google-client-id.apps.googleusercontent.com");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "google-client-secret-value");
  for (const [k, v] of Object.entries(overrides)) {
    vi.stubEnv(k, v);
  }
  resetServerEnvCacheForTests();
}

function makeOAuthTxDb(overrides: Record<string, unknown> = {}) {
  const tx = {
    authAccount: {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}),
    },
    user: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
      update: vi.fn(),
    },
    session: {
      create: vi.fn().mockResolvedValue({}),
    },
    ...overrides,
  };
  return {
    ...tx,
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx)
    ),
  };
}

beforeEach(() => {
  clearRateLimitBucketsForTests();
  stubFullOAuthEnv();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetServerEnvCacheForTests();
});

describe("Google OAuth 2.0 PKCE, State & Return-To Hardening", () => {
  it("matches RFC 7636 Appendix B PKCE S256 test vector", () => {
    const rfcVerifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    expect(computePkceS256Challenge(rfcVerifier)).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
    );
  });

  it("sanitizes returnTo paths against open-redirect vectors", () => {
    expect(sanitizeReturnToPath("/dashboard")).toBe("/dashboard");
    expect(sanitizeReturnToPath("https://evil.example/steal")).toBe("/");
    expect(sanitizeReturnToPath("//evil.example")).toBe("/");
    expect(sanitizeReturnToPath("/\\evil.example")).toBe("/");
    expect(sanitizeReturnToPath(null)).toBe("/");
  });

  it("seals and verifies OAuth state + PKCE cookie and rejects tampered, mismatched, or expired cookies", () => {
    const { payload } = generateOAuthStateAndPkce("/studio");
    const sealed = sealOAuthStateCookie(payload, TEST_STATE_KEY);

    const unsealed = verifyAndUnsealOAuthStateCookie(
      sealed,
      payload.state,
      TEST_STATE_KEY,
      payload.issuedAt + 30_000
    );
    expect(unsealed.codeVerifier).toBe(payload.codeVerifier);
    expect(unsealed.returnTo).toBe("/studio");

    // State mismatch
    expect(() =>
      verifyAndUnsealOAuthStateCookie(
        sealed,
        "wrong-state",
        TEST_STATE_KEY,
        payload.issuedAt + 1_000
      )
    ).toThrow(UnauthorizedError);

    // Tampered ciphertext
    expect(() =>
      verifyAndUnsealOAuthStateCookie(
        `${sealed}tamper`,
        payload.state,
        TEST_STATE_KEY
      )
    ).toThrow(UnauthorizedError);

    // Expired (> 10 minutes)
    expect(() =>
      verifyAndUnsealOAuthStateCookie(
        sealed,
        payload.state,
        TEST_STATE_KEY,
        payload.issuedAt + GOOGLE_OAUTH_CONSTANTS.STATE_TTL_MS + 1
      )
    ).toThrow(UnauthorizedError);

    // Missing cookie
    expect(() =>
      verifyAndUnsealOAuthStateCookie(undefined, payload.state, TEST_STATE_KEY)
    ).toThrow(UnauthorizedError);
  });
});

describe("Google Token Encryption & Verified Profile Rules", () => {
  it("refuses to store plaintext tokens when SERVER_ENCRYPTION_KEY is missing", () => {
    expect(() =>
      encryptOAuthTokensOrFail(
        { access_token: "raw-access", refresh_token: "raw-refresh" },
        null
      )
    ).toThrow(ServiceUnavailableError);
  });

  it("encrypts access and refresh tokens with AES-256-GCM", () => {
    const enc = encryptOAuthTokensOrFail(
      {
        access_token: "ya29.secret-access",
        refresh_token: "1//secret-refresh",
        expires_in: 3600,
      },
      TEST_ENC_KEY
    );
    expect(enc.accessTokenEnc).not.toContain("ya29.secret-access");
    expect(enc.refreshTokenEnc).not.toContain("1//secret-refresh");
    expect(decryptSecret(enc.accessTokenEnc, TEST_ENC_KEY)).toBe(
      "ya29.secret-access"
    );
    expect(decryptSecret(enc.refreshTokenEnc!, TEST_ENC_KEY)).toBe(
      "1//secret-refresh"
    );
    expect(enc.expiresAt).toBeInstanceOf(Date);
  });

  it("rejects Google accounts whose email_verified is false", async () => {
    const fakeFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          sub: "google-sub-1",
          email: "unverified@example.com",
          email_verified: false,
        }),
        { status: 200 }
      )
    );

    await expect(
      fetchVerifiedGoogleUserInfo("access-tok", fakeFetch as never)
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("Safe Account Creation, Linking & Status Checks", () => {
  const verifiedProfile = {
    sub: "google-sub-123",
    email: "kamil@example.com",
    email_verified: true,
    name: "Kamil",
    picture: "https://lh3.googleusercontent.com/a/avatar",
  };
  const sampleTokens = {
    access_token: "ya29.access-123",
    refresh_token: "1//refresh-123",
    expires_in: 3600,
  };

  it("creates a new verified User + encrypted AuthAccount when neither exists", async () => {
    const db = makeOAuthTxDb();
    db.user.create.mockResolvedValue({
      id: "u-created",
      email: "kamil@example.com",
      name: "Kamil",
      role: "USER",
    });

    const user = await upsertGoogleUserAndAccount({
      db: db as never,
      profile: verifiedProfile,
      tokens: sampleTokens,
      tokenEncryptionKeyBase64: TEST_ENC_KEY,
    });

    expect(user).toMatchObject({ id: "u-created", email: "kamil@example.com" });
    const createCall = db.user.create.mock.calls[0][0];
    const storedAccess = createCall.data.accounts.create.accessTokenEnc;
    expect(storedAccess).not.toContain("ya29.access-123");
    expect(decryptSecret(storedAccess, TEST_ENC_KEY)).toBe("ya29.access-123");
  });

  it("links Google account to an existing ACTIVE password user with matching verified email", async () => {
    const db = makeOAuthTxDb();
    db.user.findUnique.mockResolvedValue({
      id: "u-existing",
      email: "kamil@example.com",
      name: "Existing Name",
      avatarUrl: null,
      status: "ACTIVE",
    });
    db.user.update.mockResolvedValue({
      id: "u-existing",
      email: "kamil@example.com",
      name: "Existing Name",
      role: "USER",
    });

    const user = await upsertGoogleUserAndAccount({
      db: db as never,
      profile: verifiedProfile,
      tokens: sampleTokens,
      tokenEncryptionKeyBase64: TEST_ENC_KEY,
    });

    expect(user.id).toBe("u-existing");
    expect(db.authAccount.create).toHaveBeenCalledTimes(1);
    const createdAcc = db.authAccount.create.mock.calls[0][0].data;
    expect(createdAcc.userId).toBe("u-existing");
    expect(decryptSecret(createdAcc.accessTokenEnc, TEST_ENC_KEY)).toBe(
      "ya29.access-123"
    );
  });

  it("blocks SUSPENDED users on both existing AuthAccount and email link attempts", async () => {
    const dbLinked = makeOAuthTxDb();
    dbLinked.authAccount.findUnique.mockResolvedValue({
      id: "acc-1",
      user: { id: "u-susp", status: "SUSPENDED" },
    });

    await expect(
      upsertGoogleUserAndAccount({
        db: dbLinked as never,
        profile: verifiedProfile,
        tokens: sampleTokens,
        tokenEncryptionKeyBase64: TEST_ENC_KEY,
      })
    ).rejects.toBeInstanceOf(ForbiddenError);

    const dbByEmail = makeOAuthTxDb();
    dbByEmail.user.findUnique.mockResolvedValue({
      id: "u-susp-2",
      email: "kamil@example.com",
      status: "SUSPENDED",
    });

    await expect(
      upsertGoogleUserAndAccount({
        db: dbByEmail as never,
        profile: verifiedProfile,
        tokens: sampleTokens,
        tokenEncryptionKeyBase64: TEST_ENC_KEY,
      })
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("Google OAuth Route Handlers (Start + One-Time Callback)", () => {
  it("returns 503 cleanly when Google OAuth or SERVER_ENCRYPTION_KEY is unconfigured", async () => {
    stubFullOAuthEnv({ SERVER_ENCRYPTION_KEY: "" });
    const { GET } = await import("@/app/api/auth/google/route");
    const resp = await GET(
      new NextRequest("http://localhost:3000/api/auth/google")
    );
    expect(resp.status).toBe(503);
  });

  it("completes start -> callback redirect, issues kami_session, and clears kami_oauth_state one-time cookie", async () => {
    const db = makeOAuthTxDb();
    db.user.create.mockResolvedValue({
      id: "u-google-live",
      email: "kamil@example.com",
      name: "Kamil",
      role: "USER",
    });
    getDbClientMock.mockReturnValue(db);

    const { GET: startGet } = await import("@/app/api/auth/google/route");
    const startResp = (await startGet(
      new NextRequest(
        "http://localhost:3000/api/auth/google?returnTo=/dashboard"
      )
    )) as NextResponse;

    expect(startResp.status).toBe(302);
    const redirectLocation = new URL(startResp.headers.get("location")!);
    expect(redirectLocation.origin).toBe("https://accounts.google.com");
    expect(redirectLocation.searchParams.get("code_challenge_method")).toBe(
      "S256"
    );
    const stateParam = redirectLocation.searchParams.get("state")!;
    const stateCookie = startResp.cookies.get(
      GOOGLE_OAUTH_CONSTANTS.STATE_COOKIE_NAME
    );
    expect(stateCookie?.httpOnly).toBe(true);

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: "ya29.cb-token",
            refresh_token: "1//cb-refresh",
            expires_in: 3600,
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            sub: "google-sub-cb",
            email: "kamil@example.com",
            email_verified: true,
            name: "Kamil",
          }),
          { status: 200 }
        )
      );

    const { GET: callbackGet } = await import(
      "@/app/api/auth/google/callback/route"
    );
    const cbReq = new NextRequest(
      `http://localhost:3000/api/auth/google/callback?code=auth-code-123&state=${encodeURIComponent(stateParam)}`,
      {
        headers: {
          cookie: `${GOOGLE_OAUTH_CONSTANTS.STATE_COOKIE_NAME}=${stateCookie!.value}`,
        },
      }
    );

    const cbResp = (await callbackGet(cbReq)) as NextResponse;
    expect(cbResp.status).toBe(302);
    expect(cbResp.headers.get("location")).toBe(
      "http://localhost:3000/dashboard"
    );

    // Verify PKCE code_verifier was sent to Google token endpoint
    const tokenReqInit = fetchSpy.mock.calls[0][1];
    expect(String(tokenReqInit?.body)).toContain("code_verifier=");

    // Session cookie issued + one-time OAuth state cookie cleared (maxAge: 0)
    expect(
      cbResp.cookies.get(AUTH_CONSTANTS.USER_SESSION_COOKIE)?.httpOnly
    ).toBe(true);
    expect(
      cbResp.cookies.get(GOOGLE_OAUTH_CONSTANTS.STATE_COOKIE_NAME)?.maxAge
    ).toBe(0);

    // Failed callback also clears state cookie immediately to block replay
    const badCbResp = (await callbackGet(
      new NextRequest(
        "http://localhost:3000/api/auth/google/callback?code=x&state=tampered",
        {
          headers: {
            cookie: `${GOOGLE_OAUTH_CONSTANTS.STATE_COOKIE_NAME}=${stateCookie!.value}`,
          },
        }
      )
    )) as NextResponse;
    expect(badCbResp.status).toBe(401);
    expect(
      badCbResp.cookies.get(GOOGLE_OAUTH_CONSTANTS.STATE_COOKIE_NAME)?.maxAge
    ).toBe(0);
  });
});
