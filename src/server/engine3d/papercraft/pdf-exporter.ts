import "server-only";
import { jsPDF } from "jspdf";
import { A4_DIMENSIONS_MM } from "@/server/config/constants";
import type { PackedSheet } from "@/server/engine3d/papercraft/packing";
import type { AssemblyStepDraft } from "@/server/engine3d/papercraft/assembly-guide";

/**
 * Phase 5 PDF exporters (Master Plan §7.4, §8):
 * - `buildPapercraftPdf`: print-ready A4 cut/fold sheets (vector, 100% scale).
 * - `buildAssemblyGuidePdf`: step-by-step build guide with part references.
 * Both reuse the exact sheet/step geometry persisted to storage as SVGs.
 */

export interface PapercraftPdfParams {
  sheets: PackedSheet[];
  projectTitle: string;
  subjectName: string;
  difficulty: string;
  estimatedBuildMinutes: number;
}

export function buildPapercraftPdf(params: PapercraftPdfParams): Uint8Array {
  const doc = new jsPDF({
    unit: "mm",
    format: "a4",
    orientation: "portrait",
    compress: true,
  });

  const width = A4_DIMENSIONS_MM.PORTRAIT.widthMm;
  const height = A4_DIMENSIONS_MM.PORTRAIT.heightMm;

  params.sheets.forEach((sheet, sheetIndex) => {
    if (sheetIndex > 0) doc.addPage("a4", "portrait");

    // Header
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(17, 17, 17);
    doc.text(`${params.projectTitle} — Sheet ${sheet.sheetNumber}/${params.sheets.length}`, 10, 8);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(90, 90, 90);
    doc.text(
      `${params.subjectName} · ${params.difficulty} · ~${params.estimatedBuildMinutes} min build`,
      width - 10,
      8,
      { align: "right" }
    );
    doc.setDrawColor(150);
    doc.setLineWidth(0.2);
    doc.line(10, 10.5, width - 10, 10.5);

    for (const packed of sheet.islands) {
      const tx = (p: { x: number; y: number }) => ({
        x: p.x + packed.offset.x,
        y: p.y + packed.offset.y,
      });
      const island = packed.island;

      // Glue tabs (dotted stroke)
      doc.setDrawColor(110, 110, 110);
      doc.setLineWidth(0.25);
      for (const tab of island.glueTabs) {
        const pts = tab.points.map(tx);
        strokePolygon(doc, pts);
        const labelAt = tx(tab.points[1]);
        doc.setFontSize(5);
        doc.setTextColor(122, 92, 61);
        doc.text(tab.glueTarget, labelAt.x, labelAt.y + 1, { align: "center" });
      }

      // Panel outline (cut)
      doc.setDrawColor(17, 17, 17);
      doc.setLineWidth(0.3);
      strokePolygon(doc, island.outline.map(tx));

      // Fold lines
      for (const fold of island.foldLines) {
        const a = tx(fold.from);
        const b = tx(fold.to);
        doc.setLineDashPattern(fold.type === "mountain" ? [2, 1] : [1, 1.4], 0);
        doc.setLineWidth(0.22);
        doc.line(a.x, a.y, b.x, b.y);
        doc.setLineDashPattern([], 0);
      }

      // Part label
      const xs = island.outline.map((p) => tx(p));
      const cx = xs.reduce((s, p) => s + p.x, 0) / xs.length;
      const cy = xs.reduce((s, p) => s + p.y, 0) / xs.length;
      doc.setFillColor(224, 122, 56);
      doc.circle(cx, cy, 3.2, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.setTextColor(255, 255, 255);
      doc.text(packed.partCode, cx, cy + 1.1, { align: "center" });
    }

    // Legend + footer
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(70, 70, 70);
    doc.setLineWidth(0.3);
    doc.setDrawColor(17, 17, 17);
    doc.line(10, height - 6.4, 15, height - 6.4);
    doc.text("cut", 15.8, height - 6);
    doc.setLineDashPattern([2, 1], 0);
    doc.line(26, height - 6.4, 31, height - 6.4);
    doc.setLineDashPattern([], 0);
    doc.text("mountain fold", 31.8, height - 6);
    doc.setLineDashPattern([1, 1.4], 0);
    doc.line(48, height - 6.4, 53, height - 6.4);
    doc.setLineDashPattern([], 0);
    doc.text("valley fold", 53.8, height - 6);
    doc.setFontSize(6);
    doc.setTextColor(102, 102, 102);
    doc.text(
      "Print at 100% scale (no page scaling). Part labels match the assembly guide.",
      width / 2,
      height - 2.4,
      { align: "center" }
    );
  });

  return new Uint8Array(doc.output("arraybuffer"));
}

export interface AssemblyGuidePdfParams {
  projectTitle: string;
  subjectName: string;
  educationalOverview: string;
  difficulty: string;
  estimatedBuildMinutes: number;
  steps: AssemblyStepDraft[];
  /** partCode → part name for references. */
  partNames: Map<string, string>;
}

export function buildAssemblyGuidePdf(params: AssemblyGuidePdfParams): Uint8Array {
  const doc = new jsPDF({
    unit: "mm",
    format: "a4",
    orientation: "portrait",
    compress: true,
  });
  const width = A4_DIMENSIONS_MM.PORTRAIT.widthMm;
  const height = A4_DIMENSIONS_MM.PORTRAIT.heightMm;
  const margin = 16;
  const contentWidth = width - margin * 2;

  // Cover page
  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.setTextColor(17, 17, 17);
  doc.text(params.projectTitle, margin, 40);
  doc.setFontSize(12);
  doc.setTextColor(90, 90, 90);
  doc.text(params.subjectName, margin, 48);
  doc.setFontSize(10);
  doc.text(
    `${params.difficulty} · ~${params.estimatedBuildMinutes} min · ${params.steps.length} steps`,
    margin,
    55
  );

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(40, 40, 40);
  const overviewLines = doc.splitTextToSize(params.educationalOverview, contentWidth);
  doc.text(overviewLines, margin, 66);

  doc.setFontSize(8.5);
  doc.setTextColor(102, 102, 102);
  doc.text("Kami 3D Papercraft Studio — generated assembly guide", margin, height - 16);

  // Steps
  params.steps.forEach((step, index) => {
    if (index % 3 === 0 && index > 0) doc.addPage("a4", "portrait");
    const slot = index % 3;
    const top = 20 + slot * 88;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(224, 122, 56);
    doc.text(`Step ${step.stepNumber}`, margin, top);

    doc.setFontSize(11);
    doc.setTextColor(17, 17, 17);
    doc.text(step.title, margin + 24, top);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(40, 40, 40);
    const lines = doc.splitTextToSize(step.instructionText, contentWidth);
    doc.text(lines, margin, top + 8);

    if (step.referencePartCodes.length > 0) {
      doc.setFontSize(8.5);
      doc.setTextColor(122, 92, 61);
      const refs = step.referencePartCodes
        .map((code) => `${code} = ${params.partNames.get(code) ?? "part"}`)
        .join(" · ");
      doc.text(doc.splitTextToSize(`Parts: ${refs}`, contentWidth), margin, top + 8 + Math.max(6, lines.length * 4.6));
    }

    doc.setDrawColor(210, 210, 210);
    doc.setLineWidth(0.2);
    doc.line(margin, top + 26, width - margin, top + 26);
  });

  return new Uint8Array(doc.output("arraybuffer"));
}

function strokePolygon(
  doc: jsPDF,
  points: Array<{ x: number; y: number }>
): void {
  if (points.length < 2) return;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    doc.line(a.x, a.y, b.x, b.y);
  }
}
