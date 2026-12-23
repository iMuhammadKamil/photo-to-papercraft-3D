"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/components/session/SessionProvider";
import { PageLoader } from "@/components/ui";

/**
 * Client-side route guard. The real security boundary is enforced server-side
 * by every API route; this only redirects anonymous visitors to sign in.
 * Registered users and guest sessions both pass.
 */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const { status } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (status === "anonymous") {
      router.replace("/login");
    }
  }, [status, router]);

  if (status === "loading" || status === "anonymous") {
    return <PageLoader label="Checking your session…" />;
  }

  return <>{children}</>;
}
