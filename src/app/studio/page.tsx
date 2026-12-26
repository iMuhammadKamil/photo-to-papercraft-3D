"use client";

import React, { useCallback, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { ControlSidebar } from "@/components/ControlSidebar";
import { PrintableSheetsModal } from "@/components/PrintableSheetsModal";
import { Button, Modal } from "@/components/ui";
import {
  buildModelFromAnalysis,
  PRESET_ANALYSES,
  PresetKey,
} from "@/data/presets";
import { downloadPapercraftManualPdf } from "@/lib/exportPapercraftPdf";
import {
  exportStudioGlb,
  exportStudioObj,
  exportStudioStl,
} from "@/lib/exportModel3d";
import { AnalysisResult, DetailLevel } from "@/types/papercraft";

const PapercraftViewport = dynamic(
  () =>
    import("@/components/PapercraftViewport").then(
      (mod) => mod.PapercraftViewport
    ),
  {
    ssr: false,
    loading: () => (
      <div className="flex flex-1 items-center justify-center bg-[var(--kami-paper)] text-sm font-mono text-[var(--kami-muted)]">
        Initializing 3D Papercraft Viewport...
      </div>
    ),
  }
);

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export default function KamiStudioPage() {
  const router = useRouter();
  const [detailLevel, setDetailLevel] = useState<DetailLevel>("standard");
  const [foldProgress, setFoldProgress] = useState<number>(100);
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  const [hiddenPartIds, setHiddenPartIds] = useState<Set<string>>(() => new Set());
  const [uploadedImageUrl, setUploadedImageUrl] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string>("preset-corgi.jpg");
  const [activePreset, setActivePreset] = useState<PresetKey>("corgi");
  const [analysis, setAnalysis] = useState<AnalysisResult>(PRESET_ANALYSES.corgi);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [lastExportedFile, setLastExportedFile] = useState<string | null>(null);
  const [isSheetsOpen, setIsSheetsOpen] = useState<boolean>(false);
  const [pendingLeaveHref, setPendingLeaveHref] = useState<string | null>(null);

  const model = useMemo(
    () => buildModelFromAnalysis(analysis, detailLevel),
    [analysis, detailLevel]
  );

  const handleDetailLevelChange = (level: DetailLevel) => {
    setDetailLevel(level);
    setSelectedPartId(null);
    setHiddenPartIds(new Set());
  };

  const toggleHidePart = useCallback((partId: string) => {
    setHiddenPartIds((prev) => {
      const next = new Set(prev);
      if (next.has(partId)) next.delete(partId);
      else next.add(partId);
      return next;
    });
  }, []);

  const restoreAllParts = useCallback(() => {
    setHiddenPartIds(new Set());
  }, []);

  const runAnalysis = async (payload: {
    imageBase64?: string;
    mimeType?: string;
    fileName?: string;
    presetHint?: PresetKey;
  }) => {
    setIsAnalyzing(true);
    setAnalysisError(null);
    setSelectedPartId(null);
    setHiddenPartIds(new Set());
    setFoldProgress(0);

    try {
      const res = await fetch("/api/analyze-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          detailLevel,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as AnalysisResult;
        setAnalysis(data);
        if (data.presetKey) {
          setActivePreset(data.presetKey);
        }
      } else {
        const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
        setAnalysisError(
          errJson?.error ?? "Image analysis failed. Try a clearer photo or another preset."
        );
      }
    } catch {
      setAnalysisError("Network error during image analysis. Please try again.");
    } finally {
      setIsAnalyzing(false);
      setTimeout(() => setFoldProgress(100), 120);
    }
  };

  const handleUploadFile = async (file: File) => {
    const previewUrl = URL.createObjectURL(file);
    setUploadedImageUrl(previewUrl);
    setUploadedFileName(file.name);

    try {
      const dataUrl = await fileToDataUrl(file);
      await runAnalysis({
        imageBase64: dataUrl,
        mimeType: file.type || "image/jpeg",
        fileName: file.name,
      });
    } catch {
      setAnalysisError("Could not read the selected image file.");
      setIsAnalyzing(false);
    }
  };

  const handleSelectPreset = (preset: PresetKey) => {
    setActivePreset(preset);
    setUploadedImageUrl(null);
    setUploadedFileName(`preset-${preset}.jpg`);
    setAnalysisError(null);
    setSelectedPartId(null);
    setHiddenPartIds(new Set());
    setAnalysis(PRESET_ANALYSES[preset]);
    setFoldProgress(0);
    setTimeout(() => setFoldProgress(100), 90);
  };

  const handleRegenerate = () => {
    setSelectedPartId(null);
    setHiddenPartIds(new Set());
    setFoldProgress(0);
    setTimeout(() => setFoldProgress(100), 180);
  };

  const handleDownloadPdf = () => {
    setIsExportingPdf(true);
    try {
      const fileName = downloadPapercraftManualPdf(model);
      setLastExportedFile(fileName);
      setTimeout(() => setLastExportedFile(null), 5000);
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleExport3d = async (format: "glb" | "obj" | "stl") => {
    try {
      const fileName =
        format === "glb"
          ? await exportStudioGlb(model, hiddenPartIds)
          : format === "obj"
          ? exportStudioObj(model, hiddenPartIds)
          : exportStudioStl(model, hiddenPartIds);
      setLastExportedFile(fileName);
      setTimeout(() => setLastExportedFile(null), 5000);
    } catch {
      setAnalysisError(`Could not export ${format.toUpperCase()} model.`);
    }
  };

  const handleNavigateBack = (href: string) => {
    if (uploadedImageUrl) {
      setPendingLeaveHref(href);
    } else {
      router.push(href);
    }
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden md:flex-row">
      <ControlSidebar
        model={model}
        detailLevel={detailLevel}
        onDetailLevelChange={handleDetailLevelChange}
        selectedPartId={selectedPartId}
        onSelectPart={setSelectedPartId}
        uploadedImageUrl={uploadedImageUrl}
        onUploadFile={handleUploadFile}
        uploadedFileName={uploadedFileName}
        activePreset={activePreset}
        onSelectPreset={handleSelectPreset}
        onRegenerate={handleRegenerate}
        isAnalyzing={isAnalyzing}
        onDownloadPdf={handleDownloadPdf}
        isExportingPdf={isExportingPdf}
        lastExportedFile={lastExportedFile}
        onOpenSheetsPreview={() => setIsSheetsOpen(true)}
        analysisError={analysisError}
        onDismissError={() => setAnalysisError(null)}
        hiddenPartIds={hiddenPartIds}
        onToggleHidePart={toggleHidePart}
        onRestoreParts={restoreAllParts}
        onExport3d={handleExport3d}
        onNavigateBack={handleNavigateBack}
      />

      <PapercraftViewport
        model={model}
        foldProgress={foldProgress}
        onFoldProgressChange={setFoldProgress}
        selectedPartId={selectedPartId}
        onSelectPart={setSelectedPartId}
        hiddenPartIds={hiddenPartIds}
        onToggleHidePart={toggleHidePart}
        onRestoreParts={restoreAllParts}
      />

      <PrintableSheetsModal
        model={model}
        isOpen={isSheetsOpen}
        onClose={() => setIsSheetsOpen(false)}
        onDownloadPdf={handleDownloadPdf}
        isExportingPdf={isExportingPdf}
      />

      <Modal
        open={Boolean(pendingLeaveHref)}
        onClose={() => setPendingLeaveHref(null)}
        title="Leave 3D Studio?"
      >
        <p className="text-sm text-[var(--kami-muted)]">
          You have an uploaded photo in the live Studio session. Leave now and discard this unsaved
          preview?
        </p>
        <div className="mt-5 flex justify-end gap-3">
          <Button variant="secondary" onClick={() => setPendingLeaveHref(null)}>
            Stay in Studio
          </Button>
          <Button
            onClick={() => {
              const dest = pendingLeaveHref;
              setPendingLeaveHref(null);
              if (dest) router.push(dest);
            }}
          >
            Leave Studio
          </Button>
        </div>
      </Modal>
    </div>
  );
}
