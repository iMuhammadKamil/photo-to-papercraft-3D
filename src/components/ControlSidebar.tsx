"use client";

import React, { useRef, useState } from "react";
import Image from "next/image";
import {
  ArrowLeft,
  Box,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Layers,
  Scissors,
  Sparkles,
  Upload,
} from "lucide-react";
import { DetailLevel, PapercraftModel, PapercraftPart } from "@/types/papercraft";
import { PresetKey } from "@/data/presets";

interface ControlSidebarProps {
  model: PapercraftModel;
  detailLevel: DetailLevel;
  onDetailLevelChange: (level: DetailLevel) => void;
  selectedPartId: string | null;
  onSelectPart: (partId: string | null) => void;
  uploadedImageUrl: string | null;
  onUploadFile: (file: File) => void;
  uploadedFileName: string;
  activePreset?: PresetKey;
  onSelectPreset: (preset: PresetKey) => void;
  onRegenerate: () => void;
  isAnalyzing: boolean;
  onDownloadPdf: () => void;
  isExportingPdf: boolean;
  lastExportedFile: string | null;
  onOpenSheetsPreview: () => void;
  analysisError?: string | null;
  onDismissError?: () => void;
  hiddenPartIds?: Set<string>;
  onToggleHidePart?: (partId: string) => void;
  onRestoreParts?: () => void;
  onExport3d?: (format: "glb" | "obj" | "stl") => void;
  onNavigateBack?: (href: string) => void;
}

const DETAIL_OPTIONS: {
  id: DetailLevel;
  label: string;
  desc: string;
}[] = [
  { id: "simple", label: "Simple", desc: "4 parts" },
  { id: "standard", label: "Standard", desc: "6 parts" },
  { id: "detailed", label: "Detailed", desc: "All parts" },
];

const PRESET_CHIPS: { key: PresetKey; label: string; color: string }[] = [
  { key: "corgi", label: "Corgi", color: "#929292" },
  { key: "fox", label: "Fox", color: "#D0F701" },
  { key: "cat", label: "Cat", color: "#252525" },
];

export function ControlSidebar({
  model,
  detailLevel,
  onDetailLevelChange,
  selectedPartId,
  onSelectPart,
  uploadedImageUrl,
  onUploadFile,
  uploadedFileName,
  activePreset,
  onSelectPreset,
  onRegenerate,
  isAnalyzing,
  onDownloadPdf,
  isExportingPdf,
  lastExportedFile,
  onOpenSheetsPreview,
  analysisError,
  onDismissError,
  hiddenPartIds = new Set<string>(),
  onToggleHidePart,
  onRestoreParts,
  onExport3d,
  onNavigateBack,
}: ControlSidebarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleFile = (file: File | undefined) => {
    if (!file || !file.type.startsWith("image/")) return;
    onUploadFile(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    handleFile(e.dataTransfer.files?.[0]);
  };

  return (
    <aside className="no-print flex h-full w-full flex-col border-r border-neutral-200/70 bg-neutral-50/90 backdrop-blur-md md:w-[395px] lg:w-[416px] shrink-0">
      {/* Studio Brand Header + Back Navigation */}
      <header className="border-b border-neutral-200/70 bg-white/95 px-5 py-3 backdrop-blur-md">
        {onNavigateBack && (
          <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-neutral-200/60 pb-2">
            <button
              type="button"
              onClick={() => onNavigateBack("/dashboard")}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-bold text-[#252525] hover:bg-[#F5F5F5] cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Dashboard
            </button>
            <button
              type="button"
              onClick={() => onNavigateBack("/dashboard/history")}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[#929292] hover:bg-[#F5F5F5] hover:text-[#252525] cursor-pointer"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              My Projects
            </button>
          </div>
        )}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#252525] bg-[#252525] text-[#d0f701] shadow-xs">
              <Scissors className="h-4 w-4 text-[#d0f701]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-extrabold tracking-tight text-[#252525]">
                  Kami Studio
                </h1>
                <span className="rounded-md bg-[#d0f701] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#252525]">
                  3D
                </span>
              </div>
              <p className="text-xs text-[#929292]">Interactive Papercraft Workbench</p>
            </div>
          </div>
          <div className="text-right font-mono text-[11px] leading-tight text-[#929292]">
            <div className="font-semibold text-[#252525]">{model.totalPolygons} polys</div>
            <div>{model.totalSheets} sheets</div>
          </div>
        </div>
      </header>

      {/* Scrollable Controls */}
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
        {/* 1. Reference Photo + Preset Segmented Rail */}
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
              1. Reference Photo
            </h2>
            <span className="font-mono text-[11px] text-neutral-400 truncate max-w-[180px]">
              {uploadedFileName}
            </span>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") fileInputRef.current?.click();
            }}
            className={`group relative flex cursor-pointer items-center gap-3.5 rounded-xl border border-dashed p-3.5 shadow-sm transition-all duration-150 ease-out focus-visible:ring-2 focus-visible:ring-neutral-400 outline-none ${
              isDragging
                ? "border-[#252525] bg-[#d0f701]/20 dark:border-[#d0f701]"
                : "border-neutral-300/80 bg-white/90 hover:border-neutral-400 hover:bg-white"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => handleFile(e.target.files?.[0])}
            />

            {uploadedImageUrl ? (
              <Image
                src={uploadedImageUrl}
                alt="Uploaded reference"
                width={48}
                height={48}
                unoptimized
                className="h-12 w-12 rounded-lg border border-neutral-200/80 object-cover shrink-0"
              />
            ) : (
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#252525]/15 bg-[#252525] shadow-xs">
                <svg
                  viewBox="0 0 36 36"
                  className="h-8 w-8 transition-transform duration-150 group-hover:scale-105"
                  aria-hidden="true"
                >
                  {/* Architectural low-poly geometric studio emblems (#252525, #D0F701, #F5F5F5, #929292) */}
                  {activePreset === "fox" ? (
                    <>
                      <polygon points="5,14 10,3 16,12" fill="#929292" />
                      <polygon points="31,14 26,3 20,12" fill="#929292" />
                      <polygon points="8,11 10.5,5.5 13.5,11" fill="#D0F701" />
                      <polygon points="28,11 25.5,5.5 22.5,11" fill="#D0F701" />
                      <polygon points="4,15 18,9 32,15 18,32" fill="#F5F5F5" />
                      <polygon points="4,15 18,9 18,22 10,24" fill="#E2E2E2" />
                      <polygon points="18,9 32,15 26,24 18,22" fill="#F5F5F5" />
                      <polygon points="10,24 18,22 18,32" fill="#929292" />
                      <polygon points="26,24 18,22 18,32" fill="#DCDCDC" />
                      <polygon points="11.5,17 15,18.2 13,19.4" fill="#252525" />
                      <polygon points="24.5,17 21,18.2 23,19.4" fill="#252525" />
                      <circle cx="13.2" cy="18.1" r="0.9" fill="#D0F701" />
                      <circle cx="22.8" cy="18.1" r="0.9" fill="#D0F701" />
                      <polygon points="16.2,29.5 19.8,29.5 18,32.5" fill="#252525" />
                    </>
                  ) : activePreset === "cat" ? (
                    <>
                      <polygon points="6,14 9,4 16,11" fill="#F5F5F5" />
                      <polygon points="30,14 27,4 20,11" fill="#F5F5F5" />
                      <polygon points="8.5,11 10,6.2 13.5,10.5" fill="#929292" />
                      <polygon points="27.5,11 26,6.2 22.5,10.5" fill="#929292" />
                      <polygon points="6,14 18,10 30,14 27,26 18,31 9,26" fill="#3A3A3A" stroke="#929292" strokeWidth="0.6" />
                      <polygon points="6,14 18,10 18,21 9,26" fill="#2F2F2F" />
                      <polygon points="12,23 18,20 24,23 18,31" fill="#F5F5F5" />
                      <ellipse cx="13.2" cy="18.2" rx="2" ry="1.4" fill="#D0F701" />
                      <ellipse cx="22.8" cy="18.2" rx="2" ry="1.4" fill="#D0F701" />
                      <rect x="12.9" y="17.1" width="0.7" height="2.2" fill="#252525" />
                      <rect x="22.4" y="17.1" width="0.7" height="2.2" fill="#252525" />
                      <polygon points="16.4,24.2 19.6,24.2 18,26.5" fill="#252525" />
                    </>
                  ) : (
                    <>
                      <polygon points="6,14 10,3.5 16,12" fill="#F5F5F5" />
                      <polygon points="30,14 26,3.5 20,12" fill="#F5F5F5" />
                      <polygon points="9,11.5 11,6 14,11" fill="#929292" />
                      <polygon points="27,11.5 25,6 22,11" fill="#929292" />
                      <polygon points="8,14 18,10 28,14 25,27 18,31 11,27" fill="#929292" />
                      <polygon points="16.2,10 19.8,10 21,21 15,21" fill="#F5F5F5" />
                      <polygon points="11.5,21 18,19 24.5,21 18,31" fill="#F5F5F5" />
                      <circle cx="13.4" cy="18" r="1.5" fill="#252525" />
                      <circle cx="22.6" cy="18" r="1.5" fill="#252525" />
                      <circle cx="13.8" cy="17.6" r="0.6" fill="#D0F701" />
                      <circle cx="23" cy="17.6" r="0.6" fill="#D0F701" />
                      <polygon points="16,24.5 20,24.5 18,27.5" fill="#252525" />
                    </>
                  )}
                </svg>
              </div>
            )}

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-sm font-medium text-neutral-900">
                <Upload className="h-3.5 w-3.5 text-neutral-500 group-hover:text-[#252525] dark:text-[#d0f701] transition-colors duration-150" />
                <span>
                  {isAnalyzing
                    ? "Analyzing subject..."
                    : uploadedImageUrl
                    ? "Replace photo"
                    : "Upload animal or object"}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-neutral-500">
                Gemini Vision AI or curated presets
              </p>
            </div>
          </div>

          {analysisError && (
            <div
              role="alert"
              className="mt-2.5 flex items-start justify-between gap-2 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700"
            >
              <span>{analysisError}</span>
              {onDismissError && (
                <button
                  type="button"
                  onClick={onDismissError}
                  className="shrink-0 font-bold underline cursor-pointer"
                >
                  Dismiss
                </button>
              )}
            </div>
          )}

          {/* Segmented Preset Control Rail */}
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
              Presets
            </span>
            <div className="inline-flex items-center gap-1 rounded-xl border border-neutral-200/70 bg-neutral-100 p-1">
              {PRESET_CHIPS.map((chip) => {
                const isActive =
                  model.source === "preset" && activePreset === chip.key;
                return (
                  <button
                    key={chip.key}
                    type="button"
                    disabled={isAnalyzing}
                    onClick={() => onSelectPreset(chip.key)}
                    className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-all duration-150 ease-out active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-neutral-400 outline-none cursor-pointer ${
                      isActive
                        ? "bg-white text-neutral-900 shadow-sm border border-neutral-200/80"
                        : "bg-transparent text-neutral-600 hover:bg-neutral-200/60 hover:text-neutral-900 border border-transparent"
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: chip.color }}
                    />
                    {chip.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Subject Analysis Summary Card */}
        <section className="rounded-xl border border-neutral-200/70 bg-white/90 p-3.5 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#252525] dark:text-[#d0f701]">
                {model.source === "gemini" ? "Gemini Vision" : "Preset Blueprint"}
              </div>
              <h3 className="mt-0.5 truncate text-sm font-semibold tracking-tight text-neutral-900">
                {model.name}
              </h3>
            </div>
            <span className="shrink-0 rounded-md border border-neutral-200/80 bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-700">
              {model.difficulty}
            </span>
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-neutral-100 pt-2 text-xs text-neutral-500">
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1 font-mono text-[11px]">
                <Clock className="h-3 w-3 text-neutral-400" /> {model.estimatedTime}
              </span>
              <span className="text-neutral-300">·</span>
              <span className="font-mono text-[11px]">{model.paperWeight}</span>
            </div>
            {/* Paper Palette Swatches */}
            <div className="flex items-center -space-x-1" title="Cardstock palette">
              {Array.from(new Set(model.parts.map((p) => p.color)))
                .slice(0, 5)
                .map((hex) => (
                  <span
                    key={hex}
                    className="h-3.5 w-3.5 rounded-full border border-white ring-1 ring-neutral-200/80"
                    style={{ backgroundColor: hex }}
                  />
                ))}
            </div>
          </div>
        </section>

        {/* 2. Mesh Detail Level Segmented Rail */}
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
              2. Mesh Detail Level
            </h2>
          </div>

          <div className="grid grid-cols-3 gap-1 rounded-xl border border-neutral-200/70 bg-neutral-100 p-1">
            {DETAIL_OPTIONS.map((opt) => {
              const active = detailLevel === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onDetailLevelChange(opt.id)}
                  className={`flex flex-col items-center rounded-lg py-2 px-2 text-center transition-all duration-150 ease-out active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-neutral-400 outline-none cursor-pointer ${
                    active
                      ? "border border-neutral-900 bg-neutral-900 text-white shadow-sm"
                      : "border border-transparent bg-transparent text-neutral-600 hover:bg-neutral-200/60 hover:text-neutral-900"
                  }`}
                >
                  <span className="text-xs font-medium">{opt.label}</span>
                  <span
                    className={`mt-0.5 font-mono text-[10px] ${
                      active ? "text-neutral-300" : "text-neutral-400"
                    }`}
                  >
                    {opt.desc}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onRegenerate}
            disabled={isAnalyzing}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-[#252525]/15 bg-[#d0f701] px-4 py-2.5 text-sm font-bold text-[#252525] shadow-xs transition-all duration-150 ease-out hover:brightness-95 active:scale-[0.98] disabled:opacity-60 focus-visible:ring-2 focus-visible:ring-neutral-400 outline-none cursor-pointer"
          >
            <Sparkles className={`h-4 w-4 ${isAnalyzing ? "animate-spin" : ""}`} />
            <span>{isAnalyzing ? "Analyzing & Unfolding..." : "Generate Papercraft"}</span>
          </button>
        </section>

        {/* 3. Part Breakdown Accordion */}
        <section>
          <div className="mb-2.5 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-neutral-400" />
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                3. Part Breakdown ({model.parts.length})
              </h2>
            </div>
            {selectedPartId && (
              <button
                type="button"
                onClick={() => onSelectPart(null)}
                className="text-xs font-medium text-neutral-600 hover:text-neutral-900 transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-neutral-400 rounded outline-none cursor-pointer"
              >
                Reset selection
              </button>
            )}
          </div>

          <div className="space-y-2">
            {model.parts.map((part: PapercraftPart) => {
              const isSelected = selectedPartId === part.id;
              return (
                <button
                  key={part.id}
                  type="button"
                  onClick={() => onSelectPart(isSelected ? null : part.id)}
                  className={`w-full rounded-xl border p-3.5 text-left transition-all duration-150 ease-out focus-visible:ring-2 focus-visible:ring-neutral-400 outline-none cursor-pointer ${
                    isSelected
                      ? "border-neutral-300 bg-white ring-1 ring-neutral-900/10 shadow-sm"
                      : "border-neutral-200/70 bg-white/90 shadow-xs hover:border-neutral-300 hover:bg-white"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono text-xs font-bold transition-colors duration-150 ${
                          isSelected
                            ? "bg-[#252525] text-[#d0f701]"
                            : "bg-neutral-900 text-white"
                        }`}
                      >
                        {part.letterLabel}
                      </span>
                      <span className="truncate text-sm font-medium text-neutral-900">
                        {part.name}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="flex items-center gap-1.5 rounded-md border border-neutral-200/70 bg-neutral-100/80 px-2 py-0.5 font-mono text-[10px] text-neutral-600">
                        <span
                          className="h-2 w-2 rounded-full border border-black/15"
                          style={{ backgroundColor: part.color }}
                        />
                        {part.color}
                      </span>
                      <ChevronRight
                        className={`h-4 w-4 text-neutral-400 transition-transform duration-150 ease-out ${
                          isSelected ? "rotate-90 text-neutral-900" : ""
                        }`}
                      />
                    </div>
                  </div>

                  {isSelected && (
                    <div className="mt-3 border-t border-neutral-100 pt-2.5 text-xs space-y-2">
                      <div className="flex items-center justify-between text-[11px] text-neutral-500">
                        <span className="capitalize">{part.shapeType.replace("-", " ")}</span>
                        <span className="font-mono text-[11px] text-neutral-600">
                          {part.dimensions.width.toFixed(2)} ×{" "}
                          {part.dimensions.height.toFixed(2)} ×{" "}
                          {part.dimensions.depth.toFixed(2)} dm
                        </span>
                      </div>

                      <div className="space-y-1.5">
                        {part.foldSteps.map((step, sIdx) => (
                          <div
                            key={sIdx}
                            className="flex items-start gap-2 rounded-lg border border-neutral-200/60 bg-neutral-50/90 p-2 text-xs leading-relaxed text-neutral-700"
                          >
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                            <span>{step}</span>
                          </div>
                        ))}
                      </div>

                      <div className="flex items-center justify-between font-mono text-[10px] text-neutral-400 pt-0.5">
                        <span>Sheet {part.sheetNumber}</span>
                        <span>{part.polygonCount} facets</span>
                        <span>{part.glueTabsCount} tabs</span>
                        {onToggleHidePart && (
                          <span
                            role="button"
                            tabIndex={0}
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleHidePart(part.id);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.stopPropagation();
                                onToggleHidePart(part.id);
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded bg-[#252525] px-1.5 py-0.5 text-[10px] font-bold text-[#d0f701] cursor-pointer"
                          >
                            {hiddenPartIds.has(part.id) ? (
                              <>
                                <Eye className="h-2.5 w-2.5" /> Show
                              </>
                            ) : (
                              <>
                                <EyeOff className="h-2.5 w-2.5" /> Hide
                              </>
                            )}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Bottom Sticky Action */}
      <footer className="border-t border-neutral-200/70 bg-white/90 p-4 backdrop-blur-md">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onDownloadPdf}
            disabled={isExportingPdf}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-[#252525] bg-[#252525] px-4 py-2.5 text-sm font-semibold text-[#f5f5f5] shadow-xs transition-all duration-150 ease-out hover:bg-[#333333] active:scale-[0.98] disabled:opacity-60 focus-visible:ring-2 focus-visible:ring-[#252525] outline-none cursor-pointer"
          >
            <Download className="h-4 w-4 text-[#d0f701]" />
            <span>
              {isExportingPdf ? "Building A4 PDF..." : "Print Cut & Fold Sheets"}
            </span>
            <span className="ml-0.5 rounded-md bg-[#d0f701] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#252525]">
              {model.totalSheets + 1}p
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenSheetsPreview}
            title="Preview 2D CAD Manual Pages"
            aria-label="Preview 2D CAD Manual Pages"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-neutral-200/80 bg-neutral-100 text-neutral-600 shadow-xs transition-all duration-150 ease-out hover:bg-neutral-200 hover:text-neutral-900 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-neutral-400 outline-none cursor-pointer"
          >
            <Eye className="h-4 w-4" />
          </button>
        </div>

        {onExport3d && (
          <div className="mt-2 grid grid-cols-3 gap-1.5">
            {(["glb", "obj", "stl"] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => onExport3d(fmt)}
                className="flex items-center justify-center gap-1 rounded-lg border border-neutral-200 bg-[#F5F5F5] py-1.5 font-mono text-[11px] font-bold uppercase text-[#252525] hover:bg-[#d0f701] transition-colors cursor-pointer"
              >
                <Download className="h-3 w-3" />
                {fmt}
              </button>
            ))}
          </div>
        )}

        {hiddenPartIds.size > 0 && onRestoreParts && (
          <button
            type="button"
            onClick={onRestoreParts}
            className="mt-2 w-full rounded-lg border border-neutral-200 bg-neutral-100 py-1 text-[11px] font-semibold text-[#252525] hover:bg-neutral-200 cursor-pointer"
          >
            Restore {hiddenPartIds.size} hidden part{hiddenPartIds.size === 1 ? "" : "s"}
          </button>
        )}

        <div className="mt-2 flex items-center justify-center gap-2 text-[11px] text-neutral-500">
          {lastExportedFile ? (
            <span className="flex items-center gap-1 font-mono text-[10px] text-emerald-700 font-medium truncate">
              <Check className="h-3 w-3 shrink-0" />
              Saved {lastExportedFile}
            </span>
          ) : (
            <>
              <span className="flex items-center gap-1">
                <Box className="h-3 w-3 text-neutral-400" /> {model.name}
              </span>
              <span className="text-neutral-300">·</span>
              <span className="font-mono text-[10px]">{model.estimatedTime}</span>
            </>
          )}
        </div>
      </footer>
    </aside>
  );
}
