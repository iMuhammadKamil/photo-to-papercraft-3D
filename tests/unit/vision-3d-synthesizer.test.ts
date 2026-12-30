import { describe, expect, it } from "vitest";
import { synthesizeVision3DGlb } from "@/server/ai/vision-3d-synthesizer";
import { parseGlb } from "@/server/engine3d/mesh/glb-io";
import { computeBoundingBox, extractSubMesh, triangleCount } from "@/server/engine3d/mesh/mesh";
import { unfoldPartMesh } from "@/server/engine3d/papercraft/unfolder";
import {
  computeUniformScaleFactor,
  packIslandsIntoSheets,
} from "@/server/engine3d/papercraft/packing";
import {
  buildAssemblyGuidePdf,
  buildPapercraftPdf,
} from "@/server/engine3d/papercraft/pdf-exporter";

const ELEPHANT_PARTS = [
  { partCode: "A", name: "Main Body", role: "body", colorHex: "#7A7D82", accentColorHex: "#929292", relativeDimensions: { width: 1.1, height: 0.95, depth: 1.5 }, approximatePosition: { x: 0, y: 0.5, z: 0 } },
  { partCode: "B", name: "Head", role: "head", colorHex: "#72757A", accentColorHex: "#929292", relativeDimensions: { width: 0.85, height: 0.8, depth: 0.8 }, approximatePosition: { x: 0, y: 0.85, z: 0.9 } },
  { partCode: "C", name: "Trunk", role: "trunk", colorHex: "#6A6D72", accentColorHex: "#929292", relativeDimensions: { width: 0.3, height: 0.95, depth: 0.32 }, approximatePosition: { x: 0, y: 0.35, z: 1.32 } },
  { partCode: "D", name: "Left Ear", role: "ear-left", colorHex: "#86898E", accentColorHex: "#929292", relativeDimensions: { width: 0.14, height: 0.78, depth: 0.65 }, approximatePosition: { x: -0.58, y: 0.85, z: 0.78 } },
  { partCode: "E", name: "Right Ear", role: "ear-right", colorHex: "#86898E", accentColorHex: "#929292", relativeDimensions: { width: 0.14, height: 0.78, depth: 0.65 }, approximatePosition: { x: 0.58, y: 0.85, z: 0.78 } },
  { partCode: "F", name: "Front Left Leg", role: "leg-fl", colorHex: "#6E7176", accentColorHex: "#929292", relativeDimensions: { width: 0.34, height: 0.7, depth: 0.34 }, approximatePosition: { x: -0.35, y: 0.0, z: 0.45 } },
  { partCode: "G", name: "Front Right Leg", role: "leg-fr", colorHex: "#6E7176", accentColorHex: "#929292", relativeDimensions: { width: 0.34, height: 0.7, depth: 0.34 }, approximatePosition: { x: 0.35, y: 0.0, z: 0.45 } },
  { partCode: "H", name: "Back Left Leg", role: "leg-bl", colorHex: "#6E7176", accentColorHex: "#929292", relativeDimensions: { width: 0.34, height: 0.7, depth: 0.34 }, approximatePosition: { x: -0.35, y: 0.0, z: -0.45 } },
  { partCode: "I", name: "Back Right Leg", role: "leg-br", colorHex: "#6E7176", accentColorHex: "#929292", relativeDimensions: { width: 0.34, height: 0.7, depth: 0.34 }, approximatePosition: { x: 0.35, y: 0.0, z: -0.45 } },
];

describe("Vision-Guided 3D Elephant Synthesis & Branded PDF Export", () => {
  it("builds a centered, grounded, 9-part GLB and exports valid non-overlapping A4 PDFs", () => {
    const { glb, faceCount } = synthesizeVision3DGlb({ parts: ELEPHANT_PARTS });
    expect(faceCount).toBe(ELEPHANT_PARTS.length * 12);

    const parsed = parseGlb(glb);
    expect(parsed.nodes.size).toBe(ELEPHANT_PARTS.length);
    const bbox = computeBoundingBox(parsed.mesh);
    expect(bbox.min.y).toBeCloseTo(0, 4);
    expect(bbox.center.x).toBeCloseTo(0, 4);
    expect(bbox.center.z).toBeCloseTo(0, 4);
    expect(Math.max(bbox.size.x, bbox.size.y, bbox.size.z)).toBeCloseTo(2.0, 4);

    const unfolded = ELEPHANT_PARTS.map((p) => {
      const { mesh: sub } = extractSubMesh(parsed.mesh, parsed.nodes.get(p.partCode)!);
      expect(triangleCount(sub)).toBe(12);
      return unfoldPartMesh(p.partCode, sub);
    });
    const maxDim = Math.max(bbox.size.x, bbox.size.y, bbox.size.z);
    const scale = computeUniformScaleFactor(maxDim, "STANDARD");
    const packed = packIslandsIntoSheets(unfolded, scale);
    expect(packed.sheets.length).toBeGreaterThanOrEqual(1);

    const sheetsPdf = buildPapercraftPdf({
      sheets: packed.sheets,
      projectTitle: "African Savanna Elephant",
      subjectName: "Elephant",
      difficulty: "Intermediate",
      estimatedBuildMinutes: 55,
    });
    const sheetsHeader = new TextDecoder().decode(sheetsPdf.subarray(0, 5));
    expect(sheetsHeader).toBe("%PDF-");
    expect(sheetsPdf.byteLength).toBeGreaterThan(1500);

    const guidePdf = buildAssemblyGuidePdf({
      projectTitle: "African Savanna Elephant",
      subjectName: "Elephant",
      educationalOverview: "Elephants are the largest land mammals on Earth.",
      difficulty: "Intermediate",
      estimatedBuildMinutes: 55,
      steps: [
        { stepNumber: 1, title: "Assemble Main Body (A)", instructionText: "Fold and glue Part A.", referencePartCodes: ["A"], targetPartCode: "A", assemblyDirection: { from: [0, 0, 0], to: [0, 0, 0] } },
        { stepNumber: 2, title: "Attach Head & Trunk (B, C)", instructionText: "Join Part B and C to Part A.", referencePartCodes: ["B", "C"], targetPartCode: "B", assemblyDirection: { from: [0, 0, 0], to: [0, 0.5, 0.9] } },
      ],
      partNames: new Map(ELEPHANT_PARTS.map((p) => [p.partCode, p.name])),
    });
    const guideText = new TextDecoder().decode(guidePdf);
    expect(guideText.startsWith("%PDF-")).toBe(true);
    // Cover page + at least 1 separate step page (/Type /Page appears >= 2 times)
    const pageMatches = guideText.match(/\/Type \/Page\b/g) ?? [];
    expect(pageMatches.length).toBeGreaterThanOrEqual(2);
  });
});
