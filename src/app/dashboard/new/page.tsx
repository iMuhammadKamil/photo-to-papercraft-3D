"use client";

import React, { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ImagePlus, Sparkles } from "lucide-react";
import { api, ApiError, formatBytes } from "@/lib/api-client";
import { useSession } from "@/components/session/SessionProvider";
import { Alert, Button } from "@/components/ui";

const ALLOWED_MIME = ["image/jpeg", "image/png", "image/webp"] as const;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

const QUALITY_OPTIONS = [
  {
    value: "SIMPLE",
    label: "Simple",
    description: "4 modules — quick print, best for first builds and kids.",
  },
  {
    value: "STANDARD",
    label: "Standard",
    description: "6 modules — the balanced papercraft experience.",
  },
  {
    value: "DETAILED",
    label: "Detailed",
    description: "7+ modules — finer anatomy, more pieces and sheets.",
  },
] as const;

type Quality = (typeof QUALITY_OPTIONS)[number]["value"];

export default function NewGenerationPage() {
  const router = useRouter();
  const { status, guestRemaining, quota, refresh } = useSession();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [quality, setQuality] = useState<Quality>("STANDARD");
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const validateAndSet = useCallback((candidate: File | null | undefined) => {
    setError(null);
    if (!candidate) return;
    if (!ALLOWED_MIME.includes(candidate.type as (typeof ALLOWED_MIME)[number])) {
      setError("Unsupported format. Please use JPEG, PNG or WebP.");
      return;
    }
    if (candidate.size > MAX_FILE_BYTES) {
      setError(`Image is ${formatBytes(candidate.size)} — the limit is 10 MB.`);
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(candidate);
    setPreviewUrl(URL.createObjectURL(candidate));
  }, [previewUrl]);

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setDragActive(false);
    validateAndSet(event.dataTransfer.files?.[0]);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!file) {
      setError("Choose an image first.");
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append("image", file);
      formData.append("qualityLevel", quality);
      const result = await api.post<{ job: { id: string } }>("/api/generations", formData);
      await refresh();
      router.push(`/dashboard/generations/${result.job.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Upload failed. Please try again.");
      setSubmitting(false);
    }
  };

  const quotaReached =
    status === "user" && quota ? quota.monthlyRemaining <= 0 || quota.savedProjectsRemaining <= 0 : false;
  const guestEmpty = status === "guest" && guestRemaining !== null && guestRemaining <= 0;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-extrabold tracking-tight">New generation</h1>
      <p className="mt-1 text-sm text-[var(--kami-muted)]">
        Upload a clear photo of a single subject. Foldify handles the rest — analysis, 3D sculpting
        and papercraft sheets.
      </p>

      {guestEmpty && (
        <div className="mt-5">
          <Alert tone="warning">
            Your guest demo generation has been used.{" "}
            <Link href="/register" className="font-bold underline">
              Create a free account
            </Link>{" "}
            for 5 models per month with saved projects.
          </Alert>
        </div>
      )}
      {quotaReached && (
        <div className="mt-5">
          <Alert tone="warning">
            {quota && quota.monthlyRemaining <= 0
              ? "You have used all 5 monthly generations. Your quota resets on the 1st of next month (UTC)."
              : "Your project storage is full (5/5). Delete a project to make room."}
          </Alert>
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-6 space-y-6">
        <div
          role="button"
          tabIndex={0}
          aria-label="Upload an image"
          onClick={() => inputRef.current?.click()}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") inputRef.current?.click();
          }}
          onDragOver={(event) => {
            event.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className={`flex min-h-[240px] cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed p-6 text-center transition-colors kami-focus ${
            dragActive
              ? "border-[var(--kami-vermilion)] bg-[color-mix(in_srgb,var(--kami-vermilion)_8%,transparent)]"
              : "border-[var(--kami-border)] bg-[var(--kami-surface)]"
          }`}
        >
          {previewUrl ? (
            <div className="flex flex-col items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewUrl}
                alt="Upload preview"
                className="max-h-56 max-w-full rounded-xl object-contain shadow-sm"
              />
              <p className="text-xs text-[var(--kami-muted)]">
                {file?.name} · {file ? formatBytes(file.size) : ""} — click to replace
              </p>
            </div>
          ) : (
            <>
              <span
                aria-hidden="true"
                className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[color-mix(in_srgb,var(--kami-vermilion)_12%,transparent)] text-[var(--kami-accent-text)]"
              >
                <ImagePlus size={26} />
              </span>
              <p className="text-sm font-semibold">Drop an image here, or click to browse</p>
              <p className="text-xs text-[var(--kami-muted)]">
                JPEG, PNG or WebP · up to 10 MB · single subject works best
              </p>
            </>
          )}
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            onChange={(event) => validateAndSet(event.target.files?.[0])}
          />
        </div>

        <fieldset>
          <legend className="kami-label">Model quality</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {QUALITY_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={`flex cursor-pointer flex-col rounded-xl border p-4 transition-colors kami-focus ${
                  quality === option.value
                    ? "border-[var(--kami-vermilion)] bg-[color-mix(in_srgb,var(--kami-vermilion)_7%,transparent)]"
                    : "border-[var(--kami-border)] bg-[var(--kami-surface)]"
                }`}
              >
                <span className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="qualityLevel"
                    value={option.value}
                    checked={quality === option.value}
                    onChange={() => setQuality(option.value)}
                    className="accent-[var(--kami-accent-text)]"
                  />
                  <span className="text-sm font-bold">{option.label}</span>
                </span>
                <span className="mt-1.5 text-xs leading-relaxed text-[var(--kami-muted)]">
                  {option.description}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {error && <Alert tone="danger">{error}</Alert>}

        <div className="flex items-center justify-end gap-3">
          <Button type="submit" size="lg" loading={submitting} disabled={!file || guestEmpty || quotaReached}>
            <Sparkles size={17} aria-hidden="true" />
            Start AI generation
          </Button>
        </div>
      </form>
    </div>
  );
}
