import "server-only";
import { jsPDF } from "jspdf";
import { A4_DIMENSIONS_MM } from "@/server/config/constants";
import type { PackedSheet } from "@/server/engine3d/papercraft/packing";
import type { AssemblyStepDraft } from "@/server/engine3d/papercraft/assembly-guide";

/**
 * Branded A4 Papercraft & Assembly Guide PDF exporters (#252525, #D0F701, #F5F5F5, #929292).
 * - `buildPapercraftPdf`: print-ready A4 cut/fold templates at 100% scale with clear
 *   cut lines, dashed mountain folds, dotted valley folds, shaded glue tabs, and A-J badges.
 * - `buildAssemblyGuidePdf`: cover page + separate step pages (never overlapping cover).
 */

export interface PapercraftPdfParams {
  sheets: PackedSheet[];
  projectTitle: string;
  subjectName: string;
  difficulty: string;
  estimatedBuildMinutes: number;
}

function edgeLengthMm(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Blends an optional model part hex color 22% onto white paper so fold lines stay readable. */
function hexToSoftPaperRgb(hex?: string): [number, number, number] {
  if (!hex || !/^#[0-9A-Fa-f]{6}$/.test(hex)) return [250, 250, 250];
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return [
    Math.round(255 * 0.78 + r * 0.22),
    Math.round(255 * 0.78 + g * 0.22),
    Math.round(255 * 0.78 + b * 0.22),
  ];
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

    // Dark branded header bar (#252525 + #D0F701 badge)
    doc.setFillColor(37, 37, 37);
    doc.rect(0, 0, width, 12.5, "F");
    doc.setFillColor(208, 247, 1);
    doc.roundedRect(10, 3, 18, 6.5, 1.5, 1.5, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(37, 37, 37);
    doc.text("FOLDIFY", 19, 7.3, { align: "center" });

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(245, 245, 245);
    doc.text(
      `${params.projectTitle} — Sheet ${sheet.sheetNumber} of ${params.sheets.length}`,
      31,
      7.5
    );
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(180, 180, 180);
    doc.text(
      `${params.subjectName} · ${params.difficulty} · ~${params.estimatedBuildMinutes} min`,
      width - 10,
      7.5,
      { align: "right" }
    );

    for (const packed of sheet.islands) {
      const tx = (p: { x: number; y: number }) => ({
        x: p.x + packed.offset.x,
        y: p.y + packed.offset.y,
      });
      const island = packed.island;

      // Glue tabs: light grey fill + subtle dotted cut border
      for (const tab of island.glueTabs) {
        const pts = tab.points.map(tx);
        doc.setFillColor(238, 238, 238);
        doc.setDrawColor(146, 146, 146);
        doc.setLineWidth(0.22);
        doc.setLineDashPattern([1, 1], 0);
        fillAndStrokePolygon(doc, pts, true);
        doc.setLineDashPattern([], 0);

        // Only print tab glueTarget when tab edge is wide enough so labels never pile up
        if (pts.length >= 2 && edgeLengthMm(pts[0], pts[1]) >= 9) {
          const midX = pts.reduce((s, p) => s + p.x, 0) / pts.length;
          const midY = pts.reduce((s, p) => s + p.y, 0) / pts.length;
          doc.setFont("helvetica", "normal");
          doc.setFontSize(5.5);
          doc.setTextColor(100, 100, 100);
          doc.text(tab.glueTarget, midX, midY + 1, { align: "center" });
        }
      }

      // Panel cut outline: subtle model face color (when provided) or crisp off-white + solid #252525 cut line
      const outlinePts = island.outline.map(tx);
      const fillRgb = hexToSoftPaperRgb(island.fillColorHex);
      doc.setFillColor(fillRgb[0], fillRgb[1], fillRgb[2]);
      doc.setDrawColor(37, 37, 37);
      doc.setLineWidth(0.38);
      fillAndStrokePolygon(doc, outlinePts, true);

      // Fold lines: dashed Mountain (#252525) vs dotted Valley (#6E6E6E)
      for (const fold of island.foldLines) {
        const a = tx(fold.from);
        const b = tx(fold.to);
        doc.setDrawColor(fold.type === "mountain" ? 37 : 110, fold.type === "mountain" ? 37 : 110, fold.type === "mountain" ? 37 : 110);
        doc.setLineDashPattern(fold.type === "mountain" ? [2.2, 1.2] : [0.9, 1.4], 0);
        doc.setLineWidth(0.24);
        doc.line(a.x, a.y, b.x, b.y);
        doc.setLineDashPattern([], 0);
      }

      // High-contrast branded Part Badge (#252525 circle + #D0F701 letter)
      const cx = outlinePts.reduce((s, p) => s + p.x, 0) / outlinePts.length;
      const cy = outlinePts.reduce((s, p) => s + p.y, 0) / outlinePts.length;
      doc.setFillColor(37, 37, 37);
      doc.circle(cx, cy, 3.8, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.5);
      doc.setTextColor(208, 247, 1);
      doc.text(packed.partCode, cx, cy + 1.15, { align: "center" });
    }

    // Bottom legend bar
    doc.setFillColor(245, 245, 245);
    doc.rect(0, height - 11, width, 11, "F");
    doc.setDrawColor(215, 215, 215);
    doc.setLineWidth(0.2);
    doc.line(0, height - 11, width, height - 11);

    const ly = height - 6.8;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(37, 37, 37);

    doc.setDrawColor(37, 37, 37);
    doc.setLineWidth(0.4);
    doc.line(10, ly, 16, ly);
    doc.text("Cut (solid)", 17.5, ly + 0.8);

    doc.setLineDashPattern([2.2, 1.2], 0);
    doc.setLineWidth(0.28);
    doc.line(36, ly, 42, ly);
    doc.setLineDashPattern([], 0);
    doc.text("Mountain fold", 43.5, ly + 0.8);

    doc.setDrawColor(110, 110, 110);
    doc.setLineDashPattern([0.9, 1.4], 0);
    doc.line(68, ly, 74, ly);
    doc.setLineDashPattern([], 0);
    doc.text("Valley fold", 75.5, ly + 0.8);

    doc.setFillColor(238, 238, 238);
    doc.setDrawColor(146, 146, 146);
    doc.rect(96, ly - 1.5, 5, 3, "FD");
    doc.text("Glue tab", 102.5, ly + 0.8);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    doc.setTextColor(120, 120, 120);
    doc.text("Print A4 at 100% scale (no fit-to-page) · Part badges match Assembly Guide", width - 10, ly + 0.8, {
      align: "right",
    });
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

  // Page 1: Branded Cover Page (#252525 hero banner + parts index)
  doc.setFillColor(37, 37, 37);
  doc.rect(0, 0, width, 68, "F");
  doc.setFillColor(208, 247, 1);
  doc.roundedRect(margin, 16, 46, 7, 2, 2, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(37, 37, 37);
  doc.text("FOLDIFY 3D", margin + 23, 20.7, { align: "center" });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.setTextColor(245, 245, 245);
  doc.text(doc.splitTextToSize(params.projectTitle, contentWidth), margin, 36);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  doc.setTextColor(190, 190, 190);
  doc.text(
    `${params.subjectName} · ${params.difficulty} · ~${params.estimatedBuildMinutes} min · ${params.steps.length} steps`,
    margin,
    58
  );

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(37, 37, 37);
  doc.text("About This Model", margin, 82);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(60, 60, 60);
  const overviewLines = doc.splitTextToSize(params.educationalOverview, contentWidth);
  doc.text(overviewLines, margin, 89);

  // Parts Directory table on Cover Page
  const partsStartY = Math.min(165, 96 + overviewLines.length * 4.8 + 8);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(37, 37, 37);
  doc.text("Parts Directory (A–J)", margin, partsStartY);

  let py = partsStartY + 7;
  for (const [code, name] of params.partNames.entries()) {
    if (py > height - 24) break;
    doc.setFillColor(37, 37, 37);
    doc.circle(margin + 3.5, py - 1.2, 3, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(208, 247, 1);
    doc.text(code, margin + 3.5, py - 0.2, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(37, 37, 37);
    doc.text(name, margin + 10, py);
    py += 7.5;
  }

  doc.setFontSize(8);
  doc.setTextColor(146, 146, 146);
  doc.text("Foldify — Turn Any Photo Into 3D Papercraft · Print A4 at 100% scale", margin, height - 12);

  // Step Pages (always start on a NEW page so steps never collide with the cover!)
  params.steps.forEach((step, index) => {
    if (index % 3 === 0) {
      doc.addPage("a4", "portrait");
      doc.setFillColor(37, 37, 37);
      doc.rect(0, 0, width, 12, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.5);
      doc.setTextColor(245, 245, 245);
      doc.text(`${params.projectTitle} — Assembly Steps`, margin, 7.8);
    }

    const slot = index % 3;
    const top = 24 + slot * 86;

    doc.setFillColor(245, 245, 245);
    doc.setDrawColor(220, 220, 220);
    doc.roundedRect(margin, top - 6, contentWidth, 76, 3, 3, "FD");

    doc.setFillColor(208, 247, 1);
    doc.roundedRect(margin + 5, top - 1, 20, 6.5, 1.5, 1.5, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(37, 37, 37);
    doc.text(`STEP ${step.stepNumber}`, margin + 15, top + 3.4, { align: "center" });

    doc.setFontSize(11);
    doc.setTextColor(37, 37, 37);
    doc.text(step.title, margin + 29, top + 3.5);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(55, 55, 55);
    const lines = doc.splitTextToSize(step.instructionText, contentWidth - 10);
    doc.text(lines, margin + 5, top + 13);

    if (step.referencePartCodes.length > 0) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.setTextColor(37, 37, 37);
      const refs = step.referencePartCodes
        .map((code) => `[${code}] ${params.partNames.get(code) ?? "Part"}`)
        .join("   ");
      doc.text(
        doc.splitTextToSize(`Parts needed: ${refs}`, contentWidth - 10),
        margin + 5,
        top + 56
      );
    }
  });

  return new Uint8Array(doc.output("arraybuffer"));
}

function fillAndStrokePolygon(
  doc: jsPDF,
  points: Array<{ x: number; y: number }>,
  fill: boolean
): void {
  if (points.length < 3) return;
  const lines: Array<[number, number]> = [];
  for (let i = 1; i < points.length; i++) {
    lines.push([points[i].x - points[i - 1].x, points[i].y - points[i - 1].y]);
  }
  doc.lines(lines, points[0].x, points[0].y, [1, 1], fill ? "FD" : "S", true);
}
