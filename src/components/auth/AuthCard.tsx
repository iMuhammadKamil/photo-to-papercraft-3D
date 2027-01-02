"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Copy, KeyRound, Sparkles } from "lucide-react";
import { api, ApiError } from "@/lib/api-client";
import { useSession } from "@/components/session/SessionProvider";
import { Alert, Button, Field, Input } from "@/components/ui";
import {
  DEMO_ACCOUNT_EMAIL,
  DEMO_ACCOUNT_PASSWORD,
} from "@/shared/constants/demo-account";

function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.1c-.22-.66-.35-1.36-.35-2.1s.13-1.44.35-2.1V7.06H2.18A10.96 10.96 0 0 0 1 12c0 1.77.43 3.45 1.18 4.94l3.66-2.84z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
    </svg>
  );
}

export function AuthCard({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const { refresh } = useSession();
  const isLogin = mode === "login";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(() =>
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("oauth_error")
      : null
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [guestLoading, setGuestLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  const [copiedField, setCopiedField] = useState<"email" | "password" | null>(null);

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const nextFieldErrors: Record<string, string> = {};
    if (!emailValid) nextFieldErrors.email = "Enter a valid email address.";
    if (!isLogin && password.length < 8)
      nextFieldErrors.password = "Password must be at least 8 characters.";
    if (isLogin && password.length === 0)
      nextFieldErrors.password = "Password is required.";
    setFieldErrors(nextFieldErrors);
    if (Object.keys(nextFieldErrors).length > 0) return;

    setSubmitting(true);
    try {
      if (isLogin) {
        await api.post("/api/auth/login", { email, password });
      } else {
        await api.post("/api/auth/register", {
          email,
          password,
          name: name.trim() || undefined,
        });
      }
      await refresh();
      router.push("/dashboard");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleGuestDemo = async () => {
    setGuestLoading(true);
    setError(null);
    try {
      await api.post("/api/auth/guest");
      await refresh();
      router.push("/studio");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not start the guest demo.");
    } finally {
      setGuestLoading(false);
    }
  };

  const handleDemoUserLogin = async () => {
    setDemoLoading(true);
    setError(null);
    try {
      await api.post("/api/auth/login", {
        email: DEMO_ACCOUNT_EMAIL,
        password: DEMO_ACCOUNT_PASSWORD,
      });
      await refresh();
      router.push("/dashboard");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not sign in as the public demo user."
      );
    } finally {
      setDemoLoading(false);
    }
  };

  const copyValue = async (field: "email" | "password", value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Clipboard API unavailable in non-secure contexts
    }
  };

  return (
    <div className="flex min-h-dvh items-start justify-center bg-[var(--kami-paper)] px-4 pt-10 pb-[max(3rem,env(safe-area-inset-bottom))] sm:items-center sm:py-12">
      <div className="w-full max-w-md">
        <Link
          href="/"
          className="mb-6 inline-flex items-center gap-2.5 text-sm font-extrabold tracking-tight text-[var(--kami-ink)] kami-focus"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#252525] dark:bg-[#d0f701]">
            <svg width="18" height="18" viewBox="0 0 32 32" aria-hidden="true">
              <path d="M6 12 16 4l10 8v10l-10 6-10-6z" className="fill-[#d0f701] dark:fill-[#252525]" />
              <path d="M16 4v10m0 0 10-2m-10 2L6 12m10 2v14" className="stroke-[#252525] dark:stroke-[#d0f701]" strokeWidth="1.75" fill="none" />
            </svg>
          </span>
          <span>Foldify</span>
        </Link>

        <div className="kami-card p-6 sm:p-8 shadow-sm">
          <h1 className="text-2xl font-extrabold tracking-tight">
            {isLogin ? "Sign in to Foldify" : "Create your free account"}
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--kami-muted)]">
            {isLogin
              ? "Access your 3D papercraft projects, quotas and printable exports."
              : "5 generations/month, 5 saved projects, GLB/OBJ/STL & A4 PDF exports."}
          </p>

          <a
            href="/api/auth/google"
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--kami-border)] bg-[var(--kami-surface-2)] px-4 py-2.5 text-sm font-semibold text-[var(--kami-ink)] transition-all duration-150 hover:bg-[var(--kami-surface-3)] active:scale-[0.98] kami-focus"
          >
            <GoogleIcon />
            Continue with Google
          </a>

          <div className="my-6 flex items-center gap-3 text-xs text-[var(--kami-muted)]">
            <span className="h-px flex-1 bg-[var(--kami-border)]" aria-hidden="true" />
            or with email
            <span className="h-px flex-1 bg-[var(--kami-border)]" aria-hidden="true" />
          </div>

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {!isLogin && (
              <Field label="Name (optional)" htmlFor="name">
                <Input
                  id="name"
                  name="name"
                  autoComplete="name"
                  enterKeyHint="next"
                  maxLength={80}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Maya Chen"
                />
              </Field>
            )}
            <Field label="Email" htmlFor="email" error={fieldErrors.email}>
              <Input
                id="email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                enterKeyHint="next"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="maya@studio.com"
                aria-invalid={Boolean(fieldErrors.email)}
              />
            </Field>
            <Field
              label="Password"
              htmlFor="password"
              error={fieldErrors.password}
              hint={isLogin ? undefined : "At least 8 characters."}
            >
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete={isLogin ? "current-password" : "new-password"}
                enterKeyHint="done"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                aria-invalid={Boolean(fieldErrors.password)}
              />
            </Field>

            {error && <Alert tone="danger">{error}</Alert>}

            <Button type="submit" loading={submitting} className="w-full" size="lg">
              {isLogin ? "Sign in" : "Create free account"}
            </Button>
          </form>

          <div className="mt-6 border-t border-[var(--kami-border)] pt-4">
            <button
              type="button"
              onClick={handleGuestDemo}
              disabled={guestLoading}
              className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--kami-ink)] underline decoration-[#d0f701] decoration-2 underline-offset-4 transition-opacity duration-150 hover:opacity-80 kami-focus"
            >
              <Sparkles size={16} strokeWidth={1.75} aria-hidden="true" />
              {guestLoading ? "Starting guest session…" : "Continue as guest (1 free demo generation)"}
            </button>
          </div>

          {/* Expandable Public Demo Login Credentials — only shown when configured via env */}
          {DEMO_ACCOUNT_PASSWORD && (
          <div className="mt-4 border-t border-[var(--kami-border)] pt-4">
            <button
              type="button"
              onClick={() => setDemoOpen((open) => !open)}
              aria-expanded={demoOpen}
              className="flex w-full items-center justify-between py-1 text-left text-xs font-bold text-[var(--kami-ink)] transition-colors duration-150 hover:opacity-85 kami-focus rounded-md"
            >
              <span className="inline-flex items-center gap-2">
                <KeyRound size={16} strokeWidth={1.75} aria-hidden="true" />
                Demo Login Credentials
                <span className="rounded-full bg-[#252525] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#d0f701]">
                  Shared
                </span>
              </span>
              <ChevronDown
                size={16}
                strokeWidth={1.75}
                aria-hidden="true"
                className={`text-[var(--kami-muted)] transition-transform duration-200 ease-out ${demoOpen ? "rotate-180" : ""}`}
              />
            </button>

            {demoOpen && (
              <div className="mt-3 space-y-3 text-xs">
                <p className="text-[var(--kami-muted)] leading-relaxed">
                  Public shared demo account restricted to demo data only. Email, password, role,
                  and deletion are locked.
                </p>

                <div className="divide-y divide-[var(--kami-border)] border-y border-[var(--kami-border)]">
                  <div className="flex items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <span className="block text-[10px] font-semibold uppercase tracking-wide text-[var(--kami-muted)]">
                        Email
                      </span>
                      <code className="block truncate font-mono text-xs text-[var(--kami-ink)]">
                        {DEMO_ACCOUNT_EMAIL}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyValue("email", DEMO_ACCOUNT_EMAIL)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[var(--kami-border)] bg-[var(--kami-surface-2)] px-2.5 py-1 text-[11px] font-semibold text-[var(--kami-ink)] transition-colors duration-150 hover:bg-[var(--kami-surface-3)] kami-focus"
                    >
                      {copiedField === "email" ? <Check size={14} strokeWidth={1.75} /> : <Copy size={14} strokeWidth={1.75} />}
                      {copiedField === "email" ? "Copied" : "Copy Email"}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <span className="block text-[10px] font-semibold uppercase tracking-wide text-[var(--kami-muted)]">
                        Password
                      </span>
                      <code className="block truncate font-mono text-xs text-[var(--kami-ink)]">
                        {DEMO_ACCOUNT_PASSWORD}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyValue("password", DEMO_ACCOUNT_PASSWORD)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[var(--kami-border)] bg-[var(--kami-surface-2)] px-2.5 py-1 text-[11px] font-semibold text-[var(--kami-ink)] transition-colors duration-150 hover:bg-[var(--kami-surface-3)] kami-focus"
                    >
                      {copiedField === "password" ? <Check size={14} strokeWidth={1.75} /> : <Copy size={14} strokeWidth={1.75} />}
                      {copiedField === "password" ? "Copied" : "Copy Password"}
                    </button>
                  </div>
                </div>

                <Button
                  type="button"
                  size="sm"
                  loading={demoLoading}
                  onClick={handleDemoUserLogin}
                  className="w-full"
                >
                  Login as Demo User
                </Button>
              </div>
            )}
          </div>
          )}
        </div>

        <p className="mt-6 text-left text-sm text-[var(--kami-muted)]">
          {isLogin ? (
            <>
              New to Foldify?{" "}
              <Link href="/register" className="font-bold text-[var(--kami-ink)] underline decoration-[#d0f701] decoration-2 underline-offset-4 kami-focus">
                Create an account
              </Link>
            </>
          ) : (
            <>
              Already have an account?{" "}
              <Link href="/login" className="font-bold text-[var(--kami-ink)] underline decoration-[#d0f701] decoration-2 underline-offset-4 kami-focus">
                Sign in
              </Link>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
