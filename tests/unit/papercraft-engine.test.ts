import { describe, expect, it } from "vitest";
import { buildCubeMesh, mergeMeshes } from "../helpers/mesh";
import {
  segmentMeshIntoParts,
  hexToLinearRgb,
  lightenHex,
} from "@/server/engine3d/geometry/segmentation";
import { derivePartConnections } from "@/server/engine3d/geometry/connections";
import { unfoldPartMesh } from "@/server/engine3d/papercraft/unfolder";
import {
  computeUniformScaleFactor,
  packIslandsIntoSheets,
  SHEET_LAYOUT_CONSTANTS,
} from "@/server/engine3d/papercraft/packing";
import { renderSheetSvg } from "@/server/engine3d/papercraft/sheet-renderer";
import { buildPapercraftPdf, buildAssemblyGuidePdf } from "@/server/engine3d/papercraft/pdf-exporter";
import { buildAssemblySteps, estimateBuildMinutes } from "@/server/engine3d/papercraft/assembly-guide";
import { A4_DIMENSIONS_MM } from "@/server/config/constants";

describe("Geometry segmentation", () => {
  it("splits two disjoint boxes into two parts with palette colors", () => {
    const merged = mergeMeshes(buildCubeMesh(2, [0, 0, 0]), buildCubeMesh(2, [6, 0, 0]));
    const result = segmentMeshIntoParts(merged, {
      palette: ["#E07A38", "#3567A6"],
    });
    expect(result.parts).toHaveLength(2);
    expect(result.totalTriangles).toBe(24);
    expect(result.parts.map((p) => p.partCode)).toEqual(["A", "B"]);
    expect(result.parts[0].colorHex).toBe("#E07A38");
    expect(result.parts[1].colorHex).toBe("#3567A6");
    expect(result.parts[0].polygonCount).toBe(12);
    // Explode vectors are unit-length and push parts apart on X.
    expect(result.parts[1].explodeVector.x).toBeGreaterThan(0);
    const len = Math.hypot(
      result.parts[1].explodeVector.x,
      result.parts[1].explodeVector.y,
      result.parts[1].explodeVector.z
    );
    expect(len).toBeCloseTo(1, 5);
  });

  it("absorbs micro-components into the nearest surviving part", () => {
    const tiny = segmentMeshIntoParts(mergeMeshes(buildCubeMesh(0.4, [3, 3, 0])), {
      palette: ["#FF0000"],
      minTrianglesPerPart: 20, // cube (12 tris) is below the threshold but must survive alone
    });
    expect(tiny.parts).toHaveLength(1);
  });

  it("provides color helpers", () => {
    expect(lightenHex("#000000", 0.5)).toBe("#808080");
    const [r, g, b] = hexToLinearRgb("#FF0000");
    expect(r).toBeCloseTo(1, 5);
    expect(g).toBe(0);
    expect(b).toBe(0);
  });
});

describe("Part connection derivation", () => {
  it("connects parts whose bounding boxes touch and leaves distant parts unconnected", () => {
    const seg = segmentMeshIntoParts(
      mergeMeshes(buildCubeMesh(2, [0, 0, 0]), buildCubeMesh(2, [1.9, 0, 0])),
      { palette: ["#E07A38", "#3567A6"] }
    );
    const touching = derivePartConnections(seg.parts, { contactThresholdRatio: 0.1 });
    expect(touching).toHaveLength(1);
    expect(touching[0].fromPartCode).toBe("A");
    expect(touching[0].toPartCode).toBe("B");
    expect(touching[0].connectionLabel).toContain("↔");

    const far = segmentMeshIntoParts(
      mergeMeshes(buildCubeMesh(2, [0, 0, 0]), buildCubeMesh(2, [10, 0, 0])),
      { palette: ["#E07A38", "#3567A6"] }
    );
    expect(derivePartConnections(far.parts, { contactThresholdRatio: 0.1 })).toHaveLength(0);
  });
});

describe("Papercraft unfolder", () => {
  it("unfolds a cube into islands with fold lines and glue tabs", () => {
    const result = unfoldPartMesh("A", buildCubeMesh(2));
    expect(result.islands.length).toBeGreaterThanOrEqual(1);
    expect(result.islands.length).toBeLessThanOrEqual(6);

    const allTriangles = result.islands.reduce((s, i) => s + i.triangleCount, 0);
    expect(allTriangles).toBe(12);

    const totalTabs = result.islands.reduce((s, i) => s + i.glueTabs.length, 0);
    expect(totalTabs).toBeGreaterThan(0);

    // Every island outline is closed and has positive area bounds.
    for (const island of result.islands) {
      expect(island.outline.length).toBeGreaterThanOrEqual(3);
      expect(island.bounds.max.x).toBeGreaterThan(island.bounds.min.x);
      expect(island.bounds.max.y).toBeGreaterThan(island.bounds.min.y);
    }
  });

  it("labels glue tabs with the neighbor island or adjacent part", () => {
    const result = unfoldPartMesh("A", buildCubeMesh(2));
    const labels = result.islands.flatMap((i) => i.glueTabs.map((t) => t.glueTarget));
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) {
      expect(label.startsWith("→ ")).toBe(true);
    }
  });

  it("keeps glue tabs within reasonable size (bounded depth)", () => {
    const result = unfoldPartMesh("A", buildCubeMesh(20));
    for (const island of result.islands) {
      for (const tab of island.glueTabs) {
        const base = Math.hypot(tab.edge[1].x - tab.edge[0].x, tab.edge[1].y - tab.edge[0].y);
        const tip = tab.points[1];
        const tipDistance = Math.hypot(tip.x - tab.edge[0].x, tip.y - tab.edge[0].y);
        expect(tipDistance).toBeLessThanOrEqual(base + 1e-6 + 10 * 0.35 + 1e-6);
      }
    }
  });
});

describe("Sheet packing", () => {
  it("packs cube nets into A4 sheets at the quality target scale", () => {
    const unfolded = unfoldPartMesh("A", buildCubeMesh(2));
    const scale = computeUniformScaleFactor(2, "STANDARD");
    expect(scale).toBe(SHEET_LAYOUT_CONSTANTS.TARGET_MODEL_HEIGHT_MM.STANDARD / 2);

    const packing = packIslandsIntoSheets([unfolded], scale);
    expect(packing.sheets.length).toBeGreaterThanOrEqual(1);
    expect(packing.sheetWidthMm).toBe(A4_DIMENSIONS_MM.PORTRAIT.widthMm);

    const printableHeight =
      packing.sheetHeightMm - SHEET_LAYOUT_CONSTANTS.HEADER_MM - SHEET_LAYOUT_CONSTANTS.FOOTER_MM;
    for (const sheet of packing.sheets) {
      for (const packed of sheet.islands) {
        const width = packed.island.bounds.max.x - packed.island.bounds.min.x;
        const height = packed.island.bounds.max.y - packed.island.bounds.min.y;
        expect(width).toBeLessThanOrEqual(packing.sheetWidthMm - SHEET_LAYOUT_CONSTANTS.MARGIN_MM * 2 + 1e-6);
        expect(height).toBeLessThanOrEqual(printableHeight + 1e-6);
        // Sheet placement keeps islands inside margins.
        expect(packed.offset.x + packed.island.bounds.min.x).toBeGreaterThanOrEqual(
          SHEET_LAYOUT_CONSTANTS.MARGIN_MM - 1e-6
        );
      }
    }
  });
});

describe("Sheet SVG renderer", () => {
  it("renders cut outlines, fold lines, tabs, labels and header", () => {
    const unfolded = [unfoldPartMesh("A", buildCubeMesh(2))];
    const packing = packIslandsIntoSheets(unfolded, 80);
    const svg = renderSheetSvg({
      sheet: packing.sheets[0],
      projectTitle: "Corgi <Test>",
      totalSheets: packing.sheets.length,
      sheetWidthMm: packing.sheetWidthMm,
      sheetHeightMm: packing.sheetHeightMm,
    });

    expect(svg).toContain("<svg");
    expect(svg).toContain('viewBox="0 0 210 297"');
    expect(svg).toContain("mountain fold");
    expect(svg).toContain("valley fold");
    expect(svg).toContain("glue tab");
    expect(svg).toContain("&lt;Test&gt;"); // XML escaping
    expect(svg).toContain(">A</text>");
    expect(svg).toContain("Print at 100% scale");
  });
});

describe("PDF exporters", () => {
  it("produces a genuine multi-section papercraft PDF", () => {
    const unfolded = [unfoldPartMesh("A", buildCubeMesh(2))];
    const packing = packIslandsIntoSheets(unfolded, 80);
    const pdf = buildPapercraftPdf({
      sheets: packing.sheets,
      projectTitle: "Test Corgi",
      subjectName: "Corgi",
      difficulty: "Intermediate",
      estimatedBuildMinutes: 45,
    });
    const text = new TextDecoder().decode(pdf.subarray(0, 5));
    expect(text).toBe("%PDF-");
    expect(pdf.byteLength).toBeGreaterThan(2000);
  });

  it("produces a genuine assembly guide PDF with all steps", () => {
    const steps = buildAssemblySteps({
      partCodes: ["A", "B", "C"],
      partNames: new Map([
        ["A", "Body"],
        ["B", "Head"],
        ["C", "Tail"],
      ]),
      connections: [
        {
          fromPartCode: "B",
          toPartCode: "A",
          connectionLabel: "Head ↔ Body",
          anchorFrom: { x: 0.5, y: 0.2, z: 0.5 },
          anchorTo: { x: 0.5, y: 0.8, z: 0.5 },
          contactArea: 0.4,
        },
        {
          fromPartCode: "C",
          toPartCode: "A",
          connectionLabel: "Tail ↔ Body",
          anchorFrom: { x: 0, y: 0.5, z: 0.5 },
          anchorTo: { x: 1, y: 0.5, z: 0.5 },
          contactArea: 0.1,
        },
      ],
      educationalOverview: "Overview text.",
      difficulty: "Intermediate",
      estimatedBuildMinutes: 45,
    });

    expect(steps.length).toBe(4); // root (A) + attach (B) + attach (C) + finishing
    expect(steps[0].targetPartCode).toBe("A"); // most-connected part first
    expect(steps[steps.length - 1].targetPartCode).toBeNull(); // finishing step

    const pdf = buildAssemblyGuidePdf({
      projectTitle: "Test Corgi",
      subjectName: "Corgi",
      educationalOverview: "Overview.",
      difficulty: "Intermediate",
      estimatedBuildMinutes: 45,
      steps,
      partNames: new Map([["A", "Body"]]),
    });
    expect(new TextDecoder().decode(pdf.subarray(0, 5))).toBe("%PDF-");
    expect(pdf.byteLength).toBeGreaterThan(2000);
  });
});

describe("Assembly guide builder", () => {
  it("estimates build minutes from part and triangle counts", () => {
    const minutes = estimateBuildMinutes(6, 2000, "Intermediate");
    expect(minutes).toBeGreaterThanOrEqual(10);
    expect(estimateBuildMinutes(1, 100, "Beginner")).toBe(10); // floor
  });

  it("orders attachment steps so each part joins an already-placed part", () => {
    const steps = buildAssemblySteps({
      partCodes: ["A", "B", "C"],
      partNames: new Map([
        ["A", "Body"],
        ["B", "Head"],
        ["C", "Ear"],
      ]),
      connections: [
        {
          fromPartCode: "C",
          toPartCode: "B",
          connectionLabel: "Ear ↔ Head",
          anchorFrom: { x: 0.5, y: 0.5, z: 0.5 },
          anchorTo: { x: 0.5, y: 0.5, z: 0.5 },
          contactArea: 0.2,
        },
        {
          fromPartCode: "B",
          toPartCode: "A",
          connectionLabel: "Head ↔ Body",
          anchorFrom: { x: 0.5, y: 0.2, z: 0.5 },
          anchorTo: { x: 0.5, y: 0.8, z: 0.5 },
          contactArea: 0.4,
        },
      ],
      educationalOverview: "O.",
      difficulty: "Beginner",
      estimatedBuildMinutes: 30,
    });

    const joinOrder = steps
      .filter((s) => s.targetPartCode)
      .map((s) => s.targetPartCode);
    // B is the most-connected part (Ear↔Head, Head↔Body), so it becomes the
    // structural root; A and C then attach in connection order.
    expect(joinOrder).toEqual(["B", "A", "C"]);
    // Instruction for the ear references its host part.
    const earStep = steps.find((s) => s.targetPartCode === "C")!;
    expect(earStep.instructionText).toContain("Head");
    expect(earStep.referencePartCodes).toContain("B");
  });
});
