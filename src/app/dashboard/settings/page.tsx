"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { api, ApiError } from "@/lib/api-client";
import { useSession } from "@/components/session/SessionProvider";
import { useTheme, type ThemeMode } from "@/components/theme/ThemeProvider";
import { Alert, Button, Card, Field, Input, Modal, PageLoader } from "@/components/ui";
import { isDemoAccountEmail } from "@/shared/constants/demo-account";

interface ProfileView {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  role: string;
  themePreference: "LIGHT" | "DARK" | "SYSTEM";
  notifyInApp: boolean;
  notifyEmail: boolean;
  notifyBrowser: boolean;
}

export default function AccountSettingsPage() {
  const router = useRouter();
  const { refresh, logout } = useSession();
  const { mode, setMode } = useTheme();

  const [profile, setProfile] = useState<ProfileView | null>(null);
  const [name, setName] = useState("");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    api
      .get<{ profile: ProfileView }>("/api/account/profile")
      .then((result) => {
        setProfile(result.profile);
        setName(result.profile.name ?? "");
      })
      .catch(() => setProfile(null));
  }, []);

  const handleSave = async (updates: Record<string, unknown>) => {
    setSaveState("saving");
    setSaveError(null);
    try {
      const result = await api.patch<{ profile: ProfileView }>("/api/account/profile", updates);
      setProfile(result.profile);
      await refresh();
      setSaveState("saved");
      window.setTimeout(() => setSaveState("idle"), 2500);
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : "Could not save your settings.");
      setSaveState("error");
    }
  };

  const isDemo = isDemoAccountEmail(profile?.email);

  const handleTheme = (next: ThemeMode) => {
    setMode(next);
    if (!isDemo) {
      void handleSave({ themePreference: next === "dark" ? "DARK" : next === "light" ? "LIGHT" : "SYSTEM" });
    }
  };

  const handleDeleteAccount = async () => {
    setDeleteError(null);
    setDeleting(true);
    try {
      await api.del("/api/account/delete", {
        confirmation: deleteConfirm,
        password: deletePassword || undefined,
      });
      await logout();
      router.push("/");
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : "Could not delete the account.");
      setDeleting(false);
    }
  };

  if (!profile) {
    return <PageLoader label="Loading account settings…" />;
  }

  const confirmText = "DELETE MY ACCOUNT";

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-extrabold tracking-tight">Account settings</h1>
      <p className="mt-1 text-sm text-[var(--kami-muted)]">{profile.email}</p>

      {isDemo && (
        <div className="mt-4">
          <Alert tone="warning">
            You are signed into the shared public demo account. Profile details, password, role,
            and account deletion are locked. You can still switch Light, Dark, or System themes
            locally.
          </Alert>
        </div>
      )}

      {/* Profile */}
      <Card className="mt-6">
        <h2 className="text-sm font-extrabold">Profile</h2>
        <div className="mt-4 space-y-4">
          <Field label="Display name" htmlFor="settings-name">
            <Input
              id="settings-name"
              value={name}
              maxLength={80}
              disabled={isDemo}
              onChange={(event) => setName(event.target.value)}
              placeholder="Your name"
            />
          </Field>
          <div className="flex items-center gap-3">
            <Button
              loading={saveState === "saving"}
              disabled={isDemo || saveState === "saving"}
              onClick={() => handleSave({ name: name.trim() || null })}
            >
              Save profile
            </Button>
            {saveState === "saved" && (
              <span role="status" className="text-xs font-bold text-[var(--kami-success)]">Saved ✓</span>
            )}
            {saveState === "error" && saveError && (
              <span role="alert" className="text-xs font-bold text-[var(--kami-danger)]">{saveError}</span>
            )}
          </div>
        </div>
      </Card>

      {/* Appearance */}
      <Card className="mt-4">
        <h2 className="text-sm font-extrabold">Appearance</h2>
        <p className="mt-1 text-xs text-[var(--kami-muted)]">
          Applies instantly and syncs to your account across devices.
        </p>
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Theme preference">
          {(
            [
              ["light", "Light"],
              ["dark", "Dark"],
              ["system", "System"],
            ] as Array<[ThemeMode, string]>
          ).map(([value, label]) => (
            <Button
              key={value}
              size="sm"
              variant={mode === value ? "primary" : "secondary"}
              aria-pressed={mode === value}
              onClick={() => handleTheme(value)}
            >
              {label}
            </Button>
          ))}
        </div>
      </Card>

      {/* Notifications */}
      <Card className="mt-4">
        <h2 className="text-sm font-extrabold">Notifications</h2>
        <div className="mt-3 space-y-3">
          {(
            [
              ["notifyInApp", "In-app notifications"],
              ["notifyEmail", "Email notifications"],
              ["notifyBrowser", "Browser push notifications"],
            ] as Array<[keyof ProfileView & `notify${string}`, string]>
          ).map(([key, label]) => (
            <label key={key} className="flex items-center justify-between gap-3 text-sm">
              <span>{label}</span>
              <input
                type="checkbox"
                disabled={isDemo}
                className="h-4 w-4 accent-[#252525] dark:accent-[#d0f701]"
                checked={Boolean(profile[key])}
                onChange={(event) => handleSave({ [key]: event.target.checked })}
              />
            </label>
          ))}
        </div>
      </Card>

      {/* Danger zone */}
      {!isDemo && (
        <Card className="mt-4 border-[var(--kami-danger)]">
          <h2 className="text-sm font-extrabold text-[var(--kami-danger)]">Danger zone</h2>
          <p className="mt-1 text-xs text-[var(--kami-muted)]">
            Deleting your account permanently removes your profile, sessions, projects, uploads and
            generated artifacts. This action is immediate and cannot be undone.
          </p>
          <Button variant="danger" className="mt-3" onClick={() => setDeleteOpen(true)}>
            <Trash2 size={15} aria-hidden="true" />
            Delete account
          </Button>
        </Card>
      )}

      <Modal open={deleteOpen} onClose={() => setDeleteOpen(false)} title="Delete account permanently?">
        <p className="text-sm text-[var(--kami-muted)]">
          This is irreversible. All projects and artifacts will be purged from storage. Type{" "}
          <strong className="text-[var(--kami-ink)]">{confirmText}</strong> to confirm.
        </p>
        <div className="mt-4 space-y-3">
          <Field label="Confirmation" htmlFor="delete-confirm">
            <Input
              id="delete-confirm"
              value={deleteConfirm}
              onChange={(event) => setDeleteConfirm(event.target.value)}
              placeholder={confirmText}
              autoComplete="off"
            />
          </Field>
          <Field label="Password (optional verification)" htmlFor="delete-password">
            <Input
              id="delete-password"
              type="password"
              value={deletePassword}
              onChange={(event) => setDeletePassword(event.target.value)}
              autoComplete="current-password"
            />
          </Field>
          {deleteError && <Alert tone="danger">{deleteError}</Alert>}
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={deleting}
              disabled={deleteConfirm !== confirmText}
              onClick={handleDeleteAccount}
            >
              Delete my account
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
