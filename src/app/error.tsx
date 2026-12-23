"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Button } from "@/components/ui";

/**
 * Global error boundary (App Router): renders a recoverable error state with
 * a retry action instead of an unstyled crash screen.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Surface for observability tooling; no PII beyond the digest.
    console.error("Unhandled application error", error.digest ?? error.message);
  }, [error]);

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-2xl font-extrabold tracking-tight">Something went wrong</h1>
      <p className="max-w-md text-sm text-[var(--kami-muted)]">
        An unexpected error interrupted this page. Your projects and generations are safe — try
        again, or return to the dashboard.
      </p>
      {error.digest && (
        <p className="font-mono text-xs text-[var(--kami-muted)]">Error ID: {error.digest}</p>
      )}
      <div className="flex gap-3">
        <Button onClick={reset}>Try again</Button>
        <Link href="/dashboard">
          <Button variant="secondary">Back to dashboard</Button>
        </Link>
      </div>
    </div>
  );
}
