# Kami 3D Papercraft Studio — Deployment & Operations

## 1. Architecture

- **App**: Next.js 16.4.6 (App Router, React 19), single long-lived Node host
  (Railway / Fly.io / VPS / Docker). The design assumes one primary app
  instance: the worker dispatcher can run in-process (dev) or remotely
  (`WORKER_BASE_URL` + HMAC-signed dispatch), SSE job streams are
  connection-based, and the default in-memory rate limiter is per-process.
- **Scale-out**: set `RATE_LIMIT_STORE=postgres` to switch every rate limit to
  the shared PostgreSQL sliding window (advisory-lock safe across instances).
- **Database**: PostgreSQL 16 (Prisma 6.19.3). Both `DATABASE_URL` (pooled)
  and `DIRECT_DATABASE_URL` (direct, for migrations) must be provided when a
  pooler (e.g. Neon/PG Bouncer) is used.
- **Storage**: Cloudflare R2 (or any S3-compatible endpoint) for private
  uploads and generated artifacts. **Production fail-safe: without storage
  credentials the app returns 503 for uploads rather than falling back to
  local disk** (verified end-to-end).
- **AI providers**: Gemini (vision) + Meshy/Tripo (image-to-3D) resolved from
  the admin-managed encrypted provider registry (`ai_provider_configs`,
  encrypted at rest with `SERVER_ENCRYPTION_KEY`) with environment-variable
  fallbacks.

## 2. Environment matrix

| Variable | Required | Notes |
| --- | --- | --- |
| `NODE_ENV` | yes | `production` in deployment |
| `APP_URL` / `NEXT_PUBLIC_APP_URL` | yes | public origin (SEO, OAuth redirect, sitemap) |
| `DATABASE_URL` | yes | PostgreSQL connection (pooled OK) |
| `DIRECT_DATABASE_URL` | yes when pooled | used by Prisma migrations |
| `SERVER_ENCRYPTION_KEY` | **enforced in production** | 32-byte base64 key (`openssl rand -base64 32`) |
| `AUTH_SECRET` | **enforced in production** | ≥16 chars (`openssl rand -base64 32`) |
| `RATE_LIMIT_SALT` | recommended | ≥8 chars, unique per deployment |
| `RATE_LIMIT_STORE` | optional | `memory` (default) or `postgres` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | for Google login | redirect URI: `<APP_URL>/api/auth/google/callback` |
| `STORAGE_ENDPOINT` / `STORAGE_REGION` / `STORAGE_BUCKET_NAME` / `STORAGE_ACCESS_KEY_ID` / `STORAGE_SECRET_ACCESS_KEY` | for uploads/artifacts | S3-compatible; bucket must be private |
| `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) | for AI analysis | or configure keys in Admin → AI providers |
| `PRIMARY_3D_API_KEY` / `BACKUP_3D_API_KEY` | for image-to-3D | Meshy/Tripo keys, env fallback for the provider registry |
| `WORKER_BASE_URL` / `WORKER_SHARED_SECRET` | for remote worker | ≥16-char shared secret, HMAC-signed dispatch |
| `RESEND_API_KEY` / `EMAIL_FROM` | for email notifications | optional; email degrades gracefully without it |

Production boot fails fast (`EnvConfigurationError`) unless
`SERVER_ENCRYPTION_KEY` **and** `AUTH_SECRET` are present (verified by tests).

## 3. Deploy procedure

1. Provision PostgreSQL 16 + R2 bucket (private) + Resend domain.
2. Set the environment matrix above.
3. `npm ci && npm run build && npm run start` (build passes typecheck
   internally; keep `npm run lint` and `npm test` in CI).
4. Apply migrations at release time: `npx prisma migrate deploy`
   (uses `DIRECT_DATABASE_URL`). All migrations to date are additive.
5. Seed operational defaults once (optional):
   `npx prisma db seed`.
6. Smoke check: `GET /api/health` → `{"status":"ok"}` with healthy DB probe.

## 4. Database backups

`scripts/backup-db.sh` wraps `pg_dump` with a timestamped, gzip-compressed
snapshot. Schedule it daily (cron example: `0 2 * * *`) and ship the archive
off-host (R2 lifecycle bucket or managed backup). Restore drill:

```
gunzip < backup.sql.gz | psql "$DIRECT_DATABASE_URL"
```

Keep at least 7 daily + 4 weekly archives. The script refuses to run without
an explicit target URL so backups can never silently target the wrong host.

## 5. Security posture (verified)

- Streamed request-body size limit before JSON parsing (413; verified with a
  real 14.1 MB stream), independent of `Content-Length`.
- Upload validation: strict data-URL + MIME allowlist + canonical base64 +
  magic-byte signatures + size caps (unit-tested).
- `AUTH_SECRET` + `SERVER_ENCRYPTION_KEY` production enforcement.
- Security headers from the Next 16 proxy middleware (`src/proxy.ts`):
  `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`,
  `Permissions-Policy`, request IDs, and HSTS in production.
  No duplicates: do **not** add the same headers in `next.config.ts`.
- Rate limiting: in-memory (default) or shared PostgreSQL store; login,
  register, OAuth, generation creation/retry and account deletion are limited.
- Ownership enforced on every generation/project route (owner or ADMIN only);
  admin routes require the ADMIN role and write to the audit log.
- Provider API keys are never returned by any API (masked, stored encrypted).
- Dashboards, admin and API routes are disallowed in `robots.txt` and
  `noindex`; project artifacts are private with 60–300 s signed URLs.

## 6. Known limitations & credential-gated verification

- Gemini/Meshy/Tripo/OAuth/R2/Resend code paths are complete and contract-
  tested with mocks, but **live verification requires real credentials**
  (configure via Admin → AI providers or the environment). Without keys the
  app degrades honestly: analysis returns 503 "not configured", generation
  jobs fail with a user-facing error and stay retry-eligible.
- Production storage fail-safe verified: without R2 credentials uploads
  return 503 (never writes to local disk).
- The CSP header is intentionally deferred: add it staged (report-only first)
  once the production origin/asset setup is final, to avoid breaking Next.js
  and the three.js viewer.
