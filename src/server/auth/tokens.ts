import "server-only";
import crypto from "node:crypto";
import { AUTH_CONSTANTS } from "@/server/config/constants";
import { sha256Hex } from "@/server/security/crypto";

/**
 * Generates a 256-bit URL-safe session token. Only its SHA-256 hash is ever
 * persisted (sessions.token_hash / guest_sessions.session_token_hash).
 */
export function generateSessionToken(): string {
  return crypto
    .randomBytes(AUTH_CONSTANTS.SESSION_TOKEN_BYTES)
    .toString("base64url");
}

export function hashSessionToken(token: string): string {
  return sha256Hex(token);
}
