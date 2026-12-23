# Kami 3D Papercraft Studio

Turn any photo into a buildable low-poly papercraft sculpture: AI vision
analysis decomposes your subject into geometric modules, image-to-3D providers
sculpt the mesh, and the pipeline unfolds it into print-ready A4 sheets with an
interactive 3D workbench, educational part guides and GLB/OBJ/STL exports.

## Stack

- **Next.js 16.4.6** (App Router) · React 19 · TypeScript (strict)
- **PostgreSQL 16** via Prisma 6.19.3 (additive migrations only)
- **Cloudflare R2** (S3-compatible) private artifact storage with signed URLs
- **AI providers**: Gemini vision + Meshy/Tripo image-to-3D, managed in an
  encrypted provider registry with automatic failover
- Tailwind CSS v4 design system, light/dark/system themes, WCAG 2.2 AA tokens

## Getting started

```bash
npm ci
cp .env.example .env          # fill in DATABASE_URL at minimum
npx prisma migrate deploy     # or: npx prisma db push for scratch setups
npm run dev                   # http://localhost:3000
```

The app degrades honestly without AI credentials: the preset studio demo
(`/studio`) works fully offline, while AI analysis and 3D generation return
explicit "not configured" errors instead of fake results.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | development server |
| `npm run build` / `npm run start` | production build & serve |
| `npm test` | unit + integration tests (live PostgreSQL) |
| `npm run lint` | ESLint |
| `npx tsc --noEmit` | typecheck |
| `./scripts/backup-db.sh <url> [dir]` | timestamped PostgreSQL backup |

## Documentation

- **[DEPLOYMENT.md](./DEPLOYMENT.md)** — environment matrix, deploy procedure,
  backups, security posture and operational notes.
- `prisma/schema.prisma` — data model (users, guest sessions, generation jobs
  with 9-stage checkpoints, projects, model parts, papercraft documents,
  assembly guides, notifications, audit logs).

## Security highlights

Streamed request-body size limits before JSON parsing · magic-byte upload
validation · production-only `AUTH_SECRET`/`SERVER_ENCRYPTION_KEY` enforcement ·
HSTS + hardened headers via the Next 16 proxy · per-process or shared-PostgreSQL
rate limiting · ownership checks on every resource · admin RBAC with audit log ·
encrypted provider credentials · staged Content-Security-Policy
(report-only → enforce via `CSP_ENFORCE=true`).

## CI

`.github/workflows/ci.yml` runs ESLint, TypeScript, the full test suite against
a PostgreSQL 16 service, the additive-migration check and the production build
on every push/PR to `main` and `dev/**`.
