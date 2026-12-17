import "server-only";
import type { PackedSheet } from "@/server/engine3d/papercraft/packing";

/**
 * Phase 5 sheet renderer (Master Plan §7.3):
 * Emits print-ready SVG per sheet — cut outlines, dashed mountain/valley fold
 * lines, dotted glue tabs with targets, part labels, sheet header/footer,
 * orientation arrows and a legend. The same geometry feeds the PDF exporter.
 */

export interface RenderSheetParams {
  sheet: PackedSheet;
  projectTitle: string;
  totalSheets: number;
  sheetWidthMm: number;
  sheetHeightMm: number;
}

function pt(n: number): string {
  return Number(n.toFixed(2)).toString();
}

function pathFromPoints(points: Array<{ x: number; y: number }>): string {
  return points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${pt(p.x)} ${pt(p.y)}`)
    .join(" ");
}

export function renderSheetSvg(params: RenderSheetParams): string {
  const { sheet, projectTitle, totalSheets, sheetWidthMm, sheetHeightMm } = params;
  const elements: string[] = [];

  // Header
  elements.push(
    `<text x="${pt(sheetWidthMm - 10)}" y="8" font-family="Helvetica, Arial, sans-serif" font-size="3.2" text-anchor="end" fill="#333">Kami 3D Papercraft Studio</text>`,
    `<text x="10" y="8" font-family="Helvetica, Arial, sans-serif" font-size="4" font-weight="bold" fill="#111">${escapeXml(projectTitle)} — Sheet ${sheet.sheetNumber}/${totalSheets}</text>`,
    `<line x1="10" y1="10.5" x2="${pt(sheetWidthMm - 10)}" y2="10.5" stroke="#999" stroke-width="0.2" />`
  );

  // Legend
  elements.push(
    `<g font-family="Helvetica, Arial, sans-serif" font-size="2.8" fill="#444">`,
    `<line x1="10" y1="${pt(sheetHeightMm - 6.4)}" x2="15" y2="${pt(sheetHeightMm - 6.4)}" stroke="#111" stroke-width="0.3" /><text x="15.8" y="${pt(sheetHeightMm - 6)}">cut</text>`,
    `<line x1="26" y1="${pt(sheetHeightMm - 6.4)}" x2="31" y2="${pt(sheetHeightMm - 6.4)}" stroke="#111" stroke-width="0.3" stroke-dasharray="2,1" /><text x="31.8" y="${pt(sheetHeightMm - 6)}">mountain fold</text>`,
    `<line x1="47" y1="${pt(sheetHeightMm - 6.4)}" x2="52" y2="${pt(sheetHeightMm - 6.4)}" stroke="#111" stroke-width="0.3" stroke-dasharray="1,1.4" /><text x="52.8" y="${pt(sheetHeightMm - 6)}">valley fold</text>`,
    `<rect x="66" y="${pt(sheetHeightMm - 7.6)}" width="5" height="2.4" fill="none" stroke="#666" stroke-width="0.25" stroke-dasharray="1,0.8" /><text x="72" y="${pt(sheetHeightMm - 6)}">glue tab</text>`,
    `</g>`
  );

  for (const packed of sheet.islands) {
    const { island, offset } = packed;
    const translate = (p: { x: number; y: number }) => ({
      x: p.x + offset.x,
      y: p.y + offset.y,
    });

    const outlinePts = island.outline.map(translate);
    const fillColor = "#F5EFE6";
    elements.push(
      `<g id="island-${escapeXml(packed.partCode)}-${escapeXml(island.islandId)}">`
    );

    // Glue tabs behind the panel body.
    for (const tab of island.glueTabs) {
      const tabPts = tab.points.map(translate);
      elements.push(
        `<path d="${pathFromPoints(tabPts)} Z" fill="#FFF7EE" stroke="#666" stroke-width="0.25" stroke-dasharray="1,0.8" />`
      );
    }

    // Panel body
    elements.push(
      `<path d="${pathFromPoints(outlinePts)} Z" fill="${fillColor}" fill-opacity="0.55" stroke="#111" stroke-width="0.3" />`
    );

    // Fold lines
    for (const fold of island.foldLines) {
      const a = translate(fold.from);
      const b = translate(fold.to);
      elements.push(
        `<line x1="${pt(a.x)}" y1="${pt(a.y)}" x2="${pt(b.x)}" y2="${pt(b.y)}" stroke="#111" stroke-width="0.22" stroke-dasharray="${fold.type === "mountain" ? "2,1" : "1,1.4"}" data-fold="${fold.type}" data-deg="${pt(fold.dihedralDeg)}" />`
      );
    }

    // Tabs labels
    for (const tab of island.glueTabs) {
      const center = tab.points[1];
      const t = translate(center);
      elements.push(
        `<text x="${pt(t.x)}" y="${pt(t.y)}" font-family="Helvetica, Arial, sans-serif" font-size="1.9" fill="#7a5c3d" text-anchor="middle" transform="rotate(0)">${escapeXml(tab.glueTarget)}</text>`
      );
    }

    // Part label at the island centroid
    const cx =
      outlinePts.reduce((s, p) => s + p.x, 0) / Math.max(1, outlinePts.length);
    const cy =
      outlinePts.reduce((s, p) => s + p.y, 0) / Math.max(1, outlinePts.length);
    elements.push(
      `<circle cx="${pt(cx)}" cy="${pt(cy)}" r="3.2" fill="#E07A38" fill-opacity="0.9" />`,
      `<text x="${pt(cx)}" y="${pt(cy + 1.1)}" font-family="Helvetica, Arial, sans-serif" font-size="3.4" font-weight="bold" fill="#fff" text-anchor="middle">${escapeXml(packed.partCode)}</text>`
    );
    elements.push(`</g>`);
  }

  // Footer
  elements.push(
    `<text x="${pt(sheetWidthMm / 2)}" y="${pt(sheetHeightMm - 2.4)}" font-family="Helvetica, Arial, sans-serif" font-size="2.6" fill="#666" text-anchor="middle">Print at 100% scale (no page scaling). Part labels match the assembly guide.</text>`
  );

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetWidthMm}mm" height="${sheetHeightMm}mm" viewBox="0 0 ${pt(sheetWidthMm)} ${pt(sheetHeightMm)}">`,
    `<rect width="${pt(sheetWidthMm)}" height="${pt(sheetHeightMm)}" fill="#ffffff" />`,
    ...elements,
    `</svg>`,
  ].join("\n");

  return svg;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
