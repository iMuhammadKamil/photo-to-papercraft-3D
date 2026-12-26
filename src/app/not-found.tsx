import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-4 text-center">
      <p className="text-6xl font-extrabold tracking-tight text-[var(--kami-accent-text)]" aria-hidden="true">
        404
      </p>
      <h1 className="text-2xl font-extrabold tracking-tight">Page not found</h1>
      <p className="max-w-md text-sm text-[var(--kami-muted)]">
        The page you are looking for does not exist or has moved. Private dashboards and projects
        are never exposed to search engines — if you followed a link from a search result, that page
        is intentionally not public.
      </p>
      <div className="flex gap-3">
        <Link
          href="/"
          className="rounded-lg bg-[#d0f701] px-4 py-2 text-sm font-bold text-[#252525] hover:brightness-95 kami-focus"
        >
          Back to home
        </Link>
        <Link
          href="/studio"
          className="rounded-lg border border-[var(--kami-border)] bg-[var(--kami-surface)] px-4 py-2 text-sm font-semibold kami-focus"
        >
          Open the studio demo
        </Link>
      </div>
    </div>
  );
}
