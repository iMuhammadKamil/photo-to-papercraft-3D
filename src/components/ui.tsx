"use client";

import React from "react";
import { useEffect, useRef } from "react";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

/* ── Button ──────────────────────────────────────────────────────────── */
type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const BUTTON_STYLES: Record<ButtonVariant, string> = {
  primary:
    "bg-[var(--kami-accent-surface)] text-[var(--kami-accent-ink)] border border-[#252525]/15 hover:brightness-95 active:scale-[0.98] shadow-xs",
  secondary:
    "bg-[var(--kami-surface-2)] text-[var(--kami-ink)] border border-[var(--kami-border)] hover:bg-[var(--kami-surface-3)] active:scale-[0.98]",
  ghost:
    "bg-transparent text-[var(--kami-muted)] hover:text-[var(--kami-ink)] hover:bg-[var(--kami-surface-2)] active:scale-[0.98]",
  danger:
    "bg-[var(--kami-danger)] text-white hover:opacity-90 active:scale-[0.98]",
};

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  className = "",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  loading?: boolean;
}) {
  const sizeClass =
    size === "sm" ? "px-3 py-1.5 text-xs" : size === "lg" ? "px-6 py-3 text-base" : "px-4 py-2 text-sm";
  return (
    <button
      {...props}
      disabled={props.disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-all duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-50 kami-focus ${sizeClass} ${BUTTON_STYLES[variant]} ${className}`}
    >
      {loading && <Spinner size={14} />}
      {children}
    </button>
  );
}

/* ── Card ────────────────────────────────────────────────────────────── */
export function Card({
  className = "",
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return <div className={`kami-card p-6 ${className}`}>{children}</div>;
}

/* ── Input ───────────────────────────────────────────────────────────── */
export function Input({
  className = "",
  onFocus,
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      onFocus={(event) => {
        onFocus?.(event);
        // Keep focused inputs above virtual mobile keyboards without fighting desktop scroll.
        if (typeof window !== "undefined" && window.innerWidth < 768) {
          const el = event.currentTarget;
          window.setTimeout(() => {
            el.scrollIntoView({ behavior: "smooth", block: "center" });
          }, 180);
        }
      }}
      className={`kami-input ${className}`}
    />
  );
}

/* ── Field (label + input + error) ───────────────────────────────────── */
export function Field({
  label,
  htmlFor,
  error,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  error?: string | null;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className="kami-label">
        {label}
      </label>
      {children}
      {hint && !error && <p className="mt-1 text-xs text-[var(--kami-muted)]">{hint}</p>}
      {error && (
        <p role="alert" className="mt-1 text-xs font-medium text-[var(--kami-danger)]">
          {error}
        </p>
      )}
    </div>
  );
}

/* ── Spinner ─────────────────────────────────────────────────────────── */
export function Spinner({ size = 18 }: { size?: number }) {
  return (
    <svg
      className="animate-spin text-current"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-90" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
    </svg>
  );
}

export function PageLoader({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-[var(--kami-muted)]">
      <Spinner size={28} />
      <p className="text-sm" role="status">
        {label}
      </p>
    </div>
  );
}

/* ── Badge ───────────────────────────────────────────────────────────── */
type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info" | "progress";

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: "bg-[var(--kami-surface-3)] text-[var(--kami-muted)]",
  success: "bg-[color-mix(in_srgb,var(--kami-success)_18%,transparent)] text-[var(--kami-success)]",
  warning: "bg-[color-mix(in_srgb,var(--kami-warning)_18%,transparent)] text-[var(--kami-warning)]",
  danger: "bg-[color-mix(in_srgb,var(--kami-danger)_18%,transparent)] text-[var(--kami-danger)]",
  info: "bg-[#252525] text-[#f5f5f5] dark:bg-[#d0f701]/15 dark:text-[#d0f701]",
  progress: "bg-[#d0f701] text-[#252525]",
};

export function Badge({
  tone = "neutral",
  children,
}: {
  tone?: BadgeTone;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE_TONES[tone]}`}
    >
      {children}
    </span>
  );
}

/* ── Progress bar ────────────────────────────────────────────────────── */
export function ProgressBar({
  value,
  max,
  label,
}: {
  value: number;
  max: number;
  label?: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div>
      {label && (
        <div className="mb-1 flex justify-between text-xs text-[var(--kami-muted)]">
          <span>{label}</span>
          <span>
            {value}/{max}
          </span>
        </div>
      )}
      <div
        className="h-2 w-full overflow-hidden rounded-full bg-[var(--kami-surface-3)]"
        role="progressbar"
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-label={label ?? "progress"}
      >
        <div
          className="h-full rounded-full bg-[#252525] dark:bg-[#d0f701] transition-[width] duration-300 ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

/* ── Empty & Error states ────────────────────────────────────────────── */
export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-[var(--kami-border)] px-6 py-14 text-center">
      <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true" className="text-[var(--kami-muted)]">
        <path d="M21 15V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9" />
        <path d="M3 15h4l2 3h6l2-3h4v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      </svg>
      <h3 className="text-sm font-semibold text-[var(--kami-ink)]">{title}</h3>
      {description && <p className="max-w-sm text-sm text-[var(--kami-muted)]">{description}</p>}
      {action}
    </div>
  );
}

export function ErrorState({
  message,
  retry,
}: {
  message: string;
  retry?: () => void;
}) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-[var(--kami-danger)] bg-[color-mix(in_srgb,var(--kami-danger)_8%,transparent)] px-6 py-8 text-center">
      <p className="text-sm font-medium text-[var(--kami-danger)]">{message}</p>
      {retry && (
        <Button variant="secondary" size="sm" onClick={retry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/* ── Alert ───────────────────────────────────────────────────────────── */
export function Alert({
  tone = "info",
  children,
}: {
  tone?: "info" | "success" | "warning" | "danger";
  children: ReactNode;
}) {
  const toneClass =
    tone === "success"
      ? "border-[var(--kami-success)] text-[var(--kami-success)]"
      : tone === "warning"
        ? "border-[var(--kami-warning)] text-[var(--kami-warning)]"
        : tone === "danger"
          ? "border-[var(--kami-danger)] text-[var(--kami-danger)]"
          : "border-[var(--kami-indigo)] text-[var(--kami-indigo-text)]";
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={`rounded-lg border px-3 py-2 text-sm font-medium ${toneClass}`}
    >
      {children}
    </div>
  );
}

/* ── Modal ───────────────────────────────────────────────────────────── */
export function Modal({
  open,
  onClose,
  title,
  children,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  // Escape closes the dialog; focus moves into the dialog on open and back to
  // the trigger element on close (WCAG 2.1.2 / 2.4.3).
  useEffect(() => {
    if (!open) return;
    restoreFocusRef.current = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
        return;
      }
      // Minimal focus trap: Tab cycles within the dialog.
      if (event.key === "Tab" && dialogRef.current) {
        const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      restoreFocusRef.current?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="kami-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`kami-card kami-modal-panel max-h-[90dvh] w-full overflow-y-auto focus:outline-none ${
          wide ? "max-w-3xl" : "max-w-md"
        }`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--kami-border)] px-6 py-4">
          <h2 className="text-base font-bold text-[var(--kami-ink)]">{title}</h2>
          <button
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-lg p-1.5 text-[var(--kami-muted)] transition-colors duration-150 hover:bg-[var(--kami-surface-2)] hover:text-[var(--kami-ink)] kami-focus"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
}

/* ── Status badge mapping (job status → tone) ────────────────────────── */
export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, BadgeTone> = {
    COMPLETED: "success",
    FAILED: "danger",
    CANCELED: "neutral",
    IN_PROGRESS: "progress",
    PENDING: "warning",
    ACTIVE: "success",
    SUSPENDED: "danger",
  };
  const tone = map[status] ?? "neutral";
  const label = status.replace(/_/g, " ");
  return <Badge tone={tone}>{label}</Badge>;
}
