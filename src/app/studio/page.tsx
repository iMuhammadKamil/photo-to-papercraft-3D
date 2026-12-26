"use client";

import React, { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { ControlSidebar } from "@/components/ControlSidebar";
import { PrintableSheetsModal } from "@/components/PrintableSheetsModal";
import {
  buildModelFromAnalysis,
  PRESET_ANALYSES,
  PresetKey,
} from "@/data/presets";
import { downloadPapercraftManualPdf } from "@/lib/exportPapercraftPdf";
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
  const [detailLevel, setDetailLevel] = useState<DetailLevel>("standard");
  const [foldProgress, setFoldProgress] = useState<number>(100);
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  const [uploadedImageUrl, setUploadedImageUrl] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string>(
    "sample-corgi.jpg"
  );
  const [activePreset, setActivePreset] = useState<PresetKey>("corgi");
  const [analysis, setAnalysis] = useState<AnalysisResult>(
    PRESET_ANALYSES.corgi
  );
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [lastExportedFile, setLastExportedFile] = useState<string | null>(null);
  const [isSheetsOpen, setIsSheetsOpen] = useState<boolean>(false);

  const model = useMemo(
    () => buildModelFromAnalysis(analysis, detailLevel),
    [analysis, detailLevel]
  );

  const handleDetailLevelChange = (level: DetailLevel) => {
    setDetailLevel(level);
    setSelectedPartId(null);
  };

  const runAnalysis = async (payload: {
    imageBase64?: string;
    mimeType?: string;
    fileName?: string;
    presetHint?: PresetKey;
  }) => {
    setIsAnalyzing(true);
    setSelectedPartId(null);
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
      }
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
      setIsAnalyzing(false);
    }
  };

  const handleSelectPreset = async (preset: PresetKey) => {
    setActivePreset(preset);
    setUploadedFileName(`preset-${preset}.jpg`);
    await runAnalysis({ presetHint: preset });
  };

  const handleRegenerate = () => {
    setIsAnalyzing(true);
    setFoldProgress(0);
    setTimeout(() => {
      setIsAnalyzing(false);
      setFoldProgress(100);
    }, 550);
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
      />

      <PapercraftViewport
        model={model}
        foldProgress={foldProgress}
        onFoldProgressChange={setFoldProgress}
        selectedPartId={selectedPartId}
        onSelectPart={setSelectedPartId}
      />

      <PrintableSheetsModal
        model={model}
        isOpen={isSheetsOpen}
        onClose={() => setIsSheetsOpen(false)}
        onDownloadPdf={handleDownloadPdf}
        isExportingPdf={isExportingPdf}
      />
    </div>
  );
}
