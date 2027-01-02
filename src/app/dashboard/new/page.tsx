"use client";

import React, { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ImagePlus, RotateCcw, Scissors, Sparkles } from "lucide-react";
import { api, ApiError, formatBytes } from "@/lib/api-client";
import { useSession } from "@/components/session/SessionProvider";
import { Alert, Button } from "@/components/ui";

type QualityLevel = "SIMPLE" | "STANDARD" | "DETAILED";

const QUALITY_OPTIONS: Array<{
  value: QualityLevel;
  label: string;
  description: string;
}> = [
  {
    value: "SIMPLE",
    label: "Easy",
    description: "Fewer pieces (~200 faces), fastest to cut and glue. Great for beginners.",
  },
  {
    value: "STANDARD",
    label: "Medium",
    description: "Balanced shape and fold count (~400 faces). Recommended for most models.",
  },
  {
    value: "DETAILED",
    label: "Hard",
    description: "Sharper detail (~800 faces) with more pieces and extra pages.",
  },
];

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);

interface CreateGenerationResponse {
  job: { id: string };
}

interface CutoutResponse {
  dataUrl: string;
  width: number;
  height: number;
  method: string;
}

export default function NewGenerationPage() {
  const router = useRouter();
  const { status, quota, guestRemaining } = useSession();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [cutoutUrl, setCutoutUrl] = useState<string | null>(null);
  const [cutoutConfirmed, setCutoutConfirmed] = useState(false);
  const [cutoutLoading, setCutoutLoading] = useState(false);
  const [quality, setQuality] = useState<QualityLevel>("STANDARD");
  const [targetHeightCm, setTargetHeightCm] = useState<number>(18);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const resetPhoto = useCallback(() => {
    setFile(null);
    setPreviewUrl(null);
    setCutoutUrl(null);
    setCutoutConfirmed(false);
    setError(null);
    if (inputRef.current) inputRef.current.value = "";
  }, []);

  const validateAndSet = useCallback(async (selected: File | undefined) => {
    setError(null);
    if (!selected) return;
    if (!ALLOWED_MIME.has(selected.type)) {
      setError("Please upload a JPEG, PNG or WebP photo.");
      return;
    }
    if (selected.size > MAX_BYTES) {
      setError(`File is ${formatBytes(selected.size)}. Maximum allowed size is 10 MB.`);
      return;
    }
    setFile(selected);
    setPreviewUrl(URL.createObjectURL(selected));
    setCutoutUrl(null);
    setCutoutConfirmed(false);

    // Run background removal cutout preview
    setCutoutLoading(true);
    try {
      const form = new FormData();
      form.append("image", selected);
      const res = await api.post<CutoutResponse>("/api/cutout", form);
      setCutoutUrl(res.dataUrl);
    } catch {
      // Non-blocking: allow user to proceed with original preview if cutout preview fails
      setCutoutUrl(null);
    } finally {
      setCutoutLoading(false);
    }
  }, []);

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    void validateAndSet(event.dataTransfer.files?.[0]);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!file) {
      setError("Drop or choose a photo first.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("image", file);
      form.append("qualityLevel", quality);
      form.append("targetHeightCm", String(targetHeightCm));
      const result = await api.post<CreateGenerationResponse>("/api/generations", form);
      router.push(`/dashboard/generations/${result.job.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not start building your model.");
      setSubmitting(false);
    }
  };

  const quotaReached =
    status === "user" && quota
      ? quota.monthlyRemaining <= 0 || quota.savedProjectsRemaining <= 0
      : false;
  const guestEmpty = status === "guest" && guestRemaining !== null && guestRemaining <= 0;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-extrabold tracking-tight">Turn a photo into a paper model</h1>
      <p className="mt-1 text-sm text-[var(--kami-muted)]">
        Upload one clear subject. Foldify removes the background, builds your 3D model, and lays out
        printable A4 sheets.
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
              : "Your model library is full (5/5). Delete a saved model to make room."}
          </Alert>
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-6 space-y-6">
        {/* Step 1 & 2: Upload + Cutout Review */}
        {!file ? (
          <div
            role="button"
            tabIndex={0}
            aria-label="Drop a photo here"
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
            <span
              aria-hidden="true"
              className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#252525] text-[#d0f701]"
            >
              <ImagePlus size={24} strokeWidth={1.75} />
            </span>
            <p className="text-base font-bold">Drop a photo here, or click to choose</p>
            <p className="text-xs text-[var(--kami-muted)]">
              JPEG, PNG or WebP · up to 10 MB · one clear object works best
            </p>
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={(event) => void validateAndSet(event.target.files?.[0])}
            />
          </div>
        ) : (
          <div className="kami-card p-6">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-bold">
                <Scissors size={16} strokeWidth={1.75} aria-hidden="true" />
                <span>{cutoutConfirmed ? "Cutout confirmed" : "Check your cutout"}</span>
              </div>
              <span className="text-xs text-[var(--kami-muted)]">
                {file.name} · {formatBytes(file.size)}
              </span>
            </div>

            <div className="mt-4 flex min-h-[220px] items-center justify-center rounded-xl border border-dashed border-[var(--kami-border)] bg-[var(--kami-surface-2)] p-4">
              {cutoutLoading ? (
                <p className="text-sm text-[var(--kami-muted)]">Cutting out background…</p>
              ) : (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={cutoutUrl ?? previewUrl ?? ""}
                  alt="Subject cutout preview"
                  className="max-h-56 max-w-full rounded-lg object-contain"
                />
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-3">
              {!cutoutConfirmed && (
                <Button
                  type="button"
                  size="sm"
                  disabled={cutoutLoading}
                  onClick={() => setCutoutConfirmed(true)}
                >
                  <Check size={15} strokeWidth={1.75} aria-hidden="true" />
                  Looks good
                </Button>
              )}
              <Button type="button" variant="secondary" size="sm" onClick={resetPhoto}>
                <RotateCcw size={15} strokeWidth={1.75} aria-hidden="true" />
                Try another photo
              </Button>
            </div>
          </div>
        )}

        {/* Dashed fold-line divider */}
        <hr className="border-t border-dashed border-[var(--kami-border)]" />

        {/* Step 3: Craft Settings (Easy / Medium / Hard + Finished height in cm) */}
        <fieldset>
          <legend className="kami-label">Difficulty</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {QUALITY_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={`flex cursor-pointer flex-col rounded-xl border p-4 transition-colors kami-focus ${
                  quality === option.value
                    ? "border-[#252525] bg-[var(--kami-surface-2)] dark:border-[#d0f701]"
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

        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="target-height-cm" className="kami-label mb-0">
              Finished height
            </label>
            <span className="font-mono text-sm font-bold">{targetHeightCm} cm</span>
          </div>
          <input
            id="target-height-cm"
            type="range"
            min={12}
            max={35}
            step={1}
            value={targetHeightCm}
            onChange={(event) => setTargetHeightCm(Number(event.target.value))}
            className="mt-2 w-full accent-[#252525] dark:accent-[#d0f701]"
          />
          <div className="mt-1 flex justify-between text-[11px] text-[var(--kami-muted)]">
            <span>12 cm (desk mini)</span>
            <span>20 cm (standard)</span>
            <span>35 cm (display)</span>
          </div>
        </div>

        {/* Privacy note (Phase 7) */}
        <p className="rounded-xl border border-dashed border-[var(--kami-border)] px-4 py-3 text-xs leading-relaxed text-[var(--kami-muted)]">
          <strong>Privacy:</strong> Your photo is sent to our AI 3D model to build your papercraft
          and is automatically deleted from storage after 7 days.
        </p>

        {error && <Alert tone="danger">{error}</Alert>}

        <div className="flex items-center justify-end gap-3">
          <Button
            type="submit"
            size="lg"
            loading={submitting}
            disabled={!file || cutoutLoading || guestEmpty || quotaReached}
          >
            <Sparkles size={17} strokeWidth={1.75} aria-hidden="true" />
            Make paper model
          </Button>
        </div>
      </form>
    </div>
  );
}
