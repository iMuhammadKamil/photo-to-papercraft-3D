/**
 * Secure initial admin provisioning.
 *
 * Registration never grants the ADMIN role (verified by tests). To create the
 * first administrator, register normally first, then run this script:
 *
 *   npx tsx scripts/promote-admin.ts --email you@example.com          # dry-run
 *   npx tsx scripts/promote-admin.ts --email you@example.com --yes    # apply
 *
 * Safety rails:
 * - Requires DATABASE_URL (reads .env via @next/env, same as seed).
 * - Refuses to act without an existing account — it promotes, never creates.
 * - Refuses to act without the explicit `--yes` flag (prints a summary).
 * - Demotion is intentionally not supported here; use the admin API instead.
 */
import { loadEnvConfig } from "@next/env";
import { PrismaClient, UserRole } from "@prisma/client";

function parseArgs(argv: string[]): { email?: string; confirm: boolean } {
  const emailIndex = argv.indexOf("--email");
  const email =
    emailIndex !== -1 && argv[emailIndex + 1] ? argv[emailIndex + 1] : undefined;
  return { email, confirm: argv.includes("--yes") };
}

async function main(): Promise<void> {
  loadEnvConfig(process.cwd());
  const { email, confirm } = parseArgs(process.argv.slice(2));

  if (!email) {
    console.error("Usage: npx tsx scripts/promote-admin.ts --email <email> [--yes]");
    process.exit(1);
  }

  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is not set. Configure .env or export it first.");
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() },
      select: { id: true, email: true, name: true, role: true, status: true },
    });

    if (!user) {
      console.error(
        `No account found for ${email}. Register the account in the app first; this script only promotes existing users and never creates accounts.`
      );
      process.exit(1);
    }

    if (user.role === UserRole.ADMIN) {
      console.log(`${user.email} is already an ADMIN. Nothing to do.`);
      return;
    }

    if (!confirm) {
      console.log(
        `Dry run — would promote: ${user.email} (role ${user.role} -> ADMIN, status ${user.status}). Re-run with --yes to apply.`
      );
      return;
    }

    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { role: UserRole.ADMIN },
      select: { email: true, role: true },
    });
    console.log(`Promoted ${updated.email} to ${updated.role}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(
    "promote-admin failed:",
    err instanceof Error ? err.message : err
  );
  process.exit(1);
});
