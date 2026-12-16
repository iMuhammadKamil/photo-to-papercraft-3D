import "server-only";

export const DEFAULT_SYSTEM_LIMITS = {
  GUEST_DEMO_GENERATIONS_PER_SESSION: 1,
  FREE_USER_GENERATIONS_PER_MONTH: 5,
  FREE_USER_MAX_SAVED_PROJECTS: 5,
  MAINTENANCE_MODE_DEFAULT: false,
} as const;

/**
 * Exact user-facing storage limit message mandated by Master Plan Section 10.3.
 */
export const STORAGE_FULL_MESSAGE =
  "Your storage is full. Please delete an existing project to save a new project.";

export const SYSTEM_SETTING_KEYS = {
  GUEST_DEMO_LIMIT: "guest_demo_generations_per_session",
  FREE_MONTHLY_LIMIT: "free_user_generations_per_month",
  FREE_MAX_PROJECTS: "free_user_max_saved_projects",
  MAINTENANCE_MODE: "maintenance_mode",
} as const;

export const UPLOAD_CONSTRAINTS = {
  MAX_FILE_SIZE_BYTES: 10 * 1024 * 1024, // 10 MB
  MIN_FILE_SIZE_BYTES: 128, // Reject empty/stub files
  ALLOWED_IMAGE_MIME_TYPES: [
    "image/jpeg",
    "image/png",
    "image/webp",
  ] as const,
} as const;

export type AllowedImageMimeType =
  (typeof UPLOAD_CONSTRAINTS.ALLOWED_IMAGE_MIME_TYPES)[number];

export const A4_DIMENSIONS_MM = {
  PORTRAIT: { widthMm: 210, heightMm: 297 },
  LANDSCAPE: { widthMm: 297, heightMm: 210 },
} as const;

export const REQUEST_ID_HEADER = "x-request-id";

/**
 * Authentication & guest identity constants (Phase 2A).
 * Session tokens are 256-bit random values stored only as SHA-256 hashes;
 * cookies are httpOnly + SameSite=Lax + Secure in production.
 */
export const AUTH_CONSTANTS = {
  USER_SESSION_COOKIE: "kami_session",
  GUEST_SESSION_COOKIE: "kami_guest_session",
  USER_SESSION_TTL_MS: 30 * 24 * 60 * 60 * 1000,
  GUEST_SESSION_TTL_MS: 7 * 24 * 60 * 60 * 1000,
  SESSION_TOKEN_BYTES: 32,
  BCRYPT_COST: 12,
  AUTH_RATE_LIMIT: { limit: 5, windowMs: 60_000 },
} as const;
