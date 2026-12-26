"use client";

import React, { useRef, useState } from "react";
import Image from "next/image";
import {
  Box,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Download,
  Eye,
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
  { key: "corgi", label: "Corgi", color: "#DC7636" },
  { key: "fox", label: "Fox", color: "#D64E28" },
  { key: "cat", label: "Cat", color: "#262A32" },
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
      {/* Studio Brand Header */}
      <header className="flex items-center justify-between border-b border-neutral-200/70 bg-white/90 px-5 py-3.5 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-neutral-900 bg-neutral-900 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.15)]">
            <Scissors className="h-4 w-4 text-[#252525] dark:text-[#d0f701]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-semibold tracking-tight text-neutral-900">
                Kami Studio
              </h1>
              <span className="rounded-md border border-neutral-200/80 bg-neutral-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-neutral-600">
                v1.0
              </span>
            </div>
            <p className="text-xs text-neutral-500">3D Papercraft Workbench</p>
          </div>
        </div>
        <div className="text-right font-mono text-[11px] leading-tight text-neutral-500">
          <div className="font-medium text-neutral-800">{model.totalPolygons} polys</div>
          <div>{model.totalSheets} sheets</div>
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
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-neutral-200/80 bg-gradient-to-br from-[#F5F5F5] to-neutral-100 shadow-xs">
                <svg
                  viewBox="0 0 36 36"
                  className="h-7 w-7 transition-transform duration-150 group-hover:scale-105"
                  aria-hidden="true"
                >
                  {/* Minimalist geometric origami animal emblem */}
                  {activePreset === "fox" ? (
                    <>
                      <polygon points="5,13 10,3 16,11" fill="#1E1C1B" />
                      <polygon points="31,13 26,3 20,11" fill="#1E1C1B" />
                      <polygon points="4,15 18,9 32,15 18,32" fill="#D64E28" />
                      <polygon points="5,16 14,22 18,32 10,25" fill="#FAF5EC" />
                      <polygon points="31,16 22,22 18,32 26,25" fill="#FAF5EC" />
                      <polygon points="16.2,29 19.8,29 18,32.2" fill="#171717" />
                    </>
                  ) : activePreset === "cat" ? (
                    <>
                      <polygon points="6,14 9,4 16,11" fill="#262A32" />
                      <polygon points="30,14 27,4 20,11" fill="#262A32" />
                      <polygon points="9,7 10,12 14,11" fill="#F0A3B2" />
                      <polygon points="27,7 26,12 22,11" fill="#F0A3B2" />
                      <polygon points="7,13 18,10 29,13 27,25 18,30 9,25" fill="#2B303A" />
                      <polygon points="12,23 18,20 24,23 18,30" fill="#FAF8F4" />
                      <circle cx="13.5" cy="18.5" r="1.4" fill="#E3B341" />
                      <circle cx="22.5" cy="18.5" r="1.4" fill="#E3B341" />
                      <polygon points="16.5,24 19.5,24 18,26.2" fill="#E892A2" />
                    </>
                  ) : (
                    <>
                      <polygon points="7,14 11,4 16,12" fill="#DC7636" />
                      <polygon points="29,14 25,4 20,12" fill="#DC7636" />
                      <polygon points="10,7 11,12 14,11" fill="#F2BEB0" />
                      <polygon points="26,7 25,12 22,11" fill="#F2BEB0" />
                      <polygon points="8,14 18,10 28,14 25,27 18,30 11,27" fill="#E07D3E" />
                      <polygon points="16.5,10 19.5,10 21,21 15,21" fill="#F5F5F5" />
                      <polygon points="12,21 18,19 24,21 18,30" fill="#F5F5F5" />
                      <circle cx="13.5" cy="18" r="1.3" fill="#1F1D1B" />
                      <circle cx="22.5" cy="18" r="1.3" fill="#1F1D1B" />
                      <polygon points="16,24 20,24 18,27" fill="#171717" />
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
            className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-neutral-900 bg-neutral-900 px-4 py-2.5 text-sm font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.15),0_1px_3px_rgba(0,0,0,0.12)] transition-all duration-150 ease-out hover:bg-neutral-800 active:scale-[0.98] disabled:opacity-60 focus-visible:ring-2 focus-visible:ring-neutral-400 outline-none cursor-pointer"
          >
            <Download className="h-4 w-4 text-[#252525] dark:text-[#d0f701]" />
            <span>
              {isExportingPdf ? "Building A4 PDF..." : "Print Cut & Fold Sheets"}
            </span>
            <span className="ml-0.5 rounded-md bg-white/15 px-1.5 py-0.5 font-mono text-[10px]">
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
