"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Menu, X, Bell, LogOut, User, LayoutDashboard, Sparkles, History, Shield, Box } from "lucide-react";
import { useSession } from "@/components/session/SessionProvider";
import { ThemeToggle } from "@/components/ThemeToggle";
import { isDemoAccountEmail } from "@/shared/constants/demo-account";

function KamiLogo({ size = 28 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#252525] ring-1 ring-[#252525]/15 dark:bg-[#d0f701]">
        <svg width={size - 8} height={size - 8} viewBox="0 0 32 32" aria-hidden="true">
          <path d="M6 12 16 4l10 8v10l-10 6-10-6z" className="fill-[#d0f701] dark:fill-[#252525]" />
          <path d="M16 4v10m0 0 10-2m-10 2L6 12m10 2v14" className="stroke-[#252525] dark:stroke-[#d0f701]" strokeWidth="1.8" fill="none" />
        </svg>
      </span>
      <span className="text-sm font-extrabold tracking-tight text-[var(--kami-ink)]">
        Kami <span className="font-semibold text-[var(--kami-muted)]">Studio</span>
      </span>
    </span>
  );
}

const NAV_LINKS = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, forAuth: true },
  { href: "/dashboard/new", label: "New Model", icon: Sparkles, forAuth: true },
  { href: "/dashboard/history", label: "My Projects", icon: History, forAuth: true },
  { href: "/studio", label: "3D Studio", icon: Box, forAuth: false },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh flex-col bg-[var(--kami-paper)]">
          <div className="h-14 border-b border-[var(--kami-border)]" aria-hidden="true" />
          <div className="flex-1" />
        </div>
      }
    >
      <AppShellInner>{children}</AppShellInner>
    </Suspense>
  );
}

function AppShellInner({ children }: { children: React.ReactNode }) {
  const { status, user, logout } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  const links = NAV_LINKS.filter((link) => !link.forAuth || status === "user");
  const isAdmin = status === "user" && user?.role === "ADMIN";

  const handleSignOut = async () => {
    await logout();
    setMobileOpen(false);
    router.push("/");
  };

  const navContent = (onNavigate: () => void) => (
    <nav aria-label="Main navigation" className="flex flex-col gap-1 md:flex-row md:items-center">
      {links.map(({ href, label, icon: Icon }) => {
        const active = href === "/dashboard" ? pathname === "/dashboard" : pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors kami-focus ${
              active
                ? "bg-[#252525] text-[#d0f701] dark:bg-[#d0f701] dark:text-[#252525]"
                : "text-[var(--kami-muted)] hover:text-[var(--kami-ink)] hover:bg-[var(--kami-surface-2)]"
            }`}
          >
            {Icon && <Icon size={15} aria-hidden="true" />}
            {label}
          </Link>
        );
      })}
      {isAdmin && (
        <Link
          href="/admin"
          onClick={onNavigate}
          className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-semibold kami-focus ${
            pathname.startsWith("/admin")
              ? "bg-[#252525] text-[#d0f701] dark:bg-[#d0f701] dark:text-[#252525]"
              : "text-[var(--kami-muted)] hover:text-[var(--kami-ink)] hover:bg-[var(--kami-surface-2)]"
          }`}
        >
          <Shield size={15} aria-hidden="true" />
          Admin
        </Link>
      )}
    </nav>
  );

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--kami-paper)]">
      <a href="#main" className="kami-skip-link">
        Skip to main content
      </a>
      <header className="sticky top-0 z-40 border-b border-[var(--kami-border)] bg-[color-mix(in_srgb,var(--kami-paper)_92%,transparent)] backdrop-blur no-print">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-4">
            <Link href="/" aria-label="Kami Studio home" className="kami-focus rounded-md">
              <KamiLogo />
            </Link>
            <div className="hidden lg:block">{navContent(() => undefined)}</div>
          </div>

          <div className="flex items-center gap-2">
            <ThemeToggle />
            {status === "user" && (
              <Link
                href="/dashboard#activity"
                aria-label="Notifications"
                className="hidden rounded-lg p-2 text-[var(--kami-muted)] hover:bg-[var(--kami-surface-2)] hover:text-[var(--kami-ink)] lg:block kami-focus"
              >
                <Bell size={17} aria-hidden="true" />
              </Link>
            )}
            {status === "user" && user ? (
              <div className="hidden items-center gap-2 lg:flex">
                {isDemoAccountEmail(user.email) && (
                  <span className="rounded-full bg-[#d0f701] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-[#252525]">
                    Public Demo
                  </span>
                )}
                <Link
                  href="/dashboard/settings"
                  className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-semibold text-[var(--kami-ink)] hover:bg-[var(--kami-surface-2)] kami-focus"
                >
                  <span
                    aria-hidden="true"
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-[#252525] text-xs font-bold text-[#d0f701] dark:bg-[#d0f701] dark:text-[#252525]"
                  >
                    {(user.name ?? user.email).slice(0, 1).toUpperCase()}
                  </span>
                  <span className="max-w-[130px] truncate">{user.name ?? user.email}</span>
                </Link>
                <button
                  onClick={handleSignOut}
                  aria-label="Sign out"
                  title="Sign out"
                  className="rounded-lg p-2 text-[var(--kami-muted)] hover:bg-[var(--kami-surface-2)] hover:text-[var(--kami-danger)] kami-focus"
                >
                  <LogOut size={16} aria-hidden="true" />
                </button>
              </div>
            ) : status === "anonymous" || status === "guest" ? (
              <div className="hidden items-center gap-2 lg:flex">
                <Link
                  href="/login"
                  className="rounded-lg px-3 py-2 text-sm font-semibold text-[var(--kami-ink)] hover:bg-[var(--kami-surface-2)] kami-focus"
                >
                  Sign in
                </Link>
                <Link
                  href="/register"
                  className="rounded-lg bg-[#d0f701] px-3.5 py-2 text-sm font-bold text-[#252525] hover:brightness-95 kami-focus"
                >
                  Get started
                </Link>
              </div>
            ) : null}

            <button
              className="rounded-lg p-2 text-[var(--kami-ink)] hover:bg-[var(--kami-surface-2)] lg:hidden kami-focus"
              onClick={() => setMobileOpen((open) => !open)}
              aria-expanded={mobileOpen}
              aria-label={mobileOpen ? "Close menu" : "Open menu"}
            >
              {mobileOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div className="border-t border-[var(--kami-border)] bg-[var(--kami-surface)] px-4 py-3 lg:hidden">
            {navContent(() => setMobileOpen(false))}
            <div className="mt-3 flex flex-col gap-2 border-t border-[var(--kami-border)] pt-3">
              {status === "user" && user ? (
                <>
                  <Link
                    href="/dashboard/settings"
                    onClick={() => setMobileOpen(false)}
                    className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-[var(--kami-ink)] kami-focus"
                  >
                    <User size={15} aria-hidden="true" />
                    {user.name ?? user.email} — Settings
                  </Link>
                  <button
                    onClick={handleSignOut}
                    className="flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold text-[var(--kami-danger)] kami-focus"
                  >
                    <LogOut size={15} aria-hidden="true" />
                    Sign out
                  </button>
                </>
              ) : (
                <>
                  <Link
                    href="/login"
                    onClick={() => setMobileOpen(false)}
                    className="rounded-lg px-3 py-2 text-sm font-semibold text-[var(--kami-ink)] kami-focus"
                  >
                    Sign in
                  </Link>
                  <Link
                    href="/register"
                    onClick={() => setMobileOpen(false)}
                    className="rounded-lg bg-[#d0f701] px-3 py-2 text-center text-sm font-bold text-[#252525] kami-focus"
                  >
                    Get started
                  </Link>
                </>
              )}
            </div>
          </div>
        )}
      </header>

      <main id="main" className="flex-1">
        {children}
      </main>

      <footer className="border-t border-[var(--kami-border)] py-6 no-print">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-4 text-xs text-[var(--kami-muted)] sm:flex-row sm:px-6">
          <p>Kami 3D Papercraft Studio — turn photos into buildable paper art.</p>
          <div className="flex gap-4">
            <Link href="/studio" className="hover:text-[var(--kami-ink)] kami-focus">
              Studio Demo
            </Link>
            <Link href="/register" className="hover:text-[var(--kami-ink)] kami-focus">
              Create account
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
