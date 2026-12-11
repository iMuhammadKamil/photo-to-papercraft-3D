import { jsPDF } from "jspdf";
import { buildIsometricDiagram } from "@/lib/isometricManualRenderer";
import { buildPolyhedralUnfoldedNet, Pt2 } from "@/lib/netGeometry";
import { PapercraftModel, PapercraftPart } from "@/types/papercraft";

const PAGE_W = 210; // A4 portrait width (mm)
const PAGE_H = 297; // A4 portrait height (mm)
const M = 14; // Editorial margin for Cover & How-to-Build pages (mm)
const CW = PAGE_W - M * 2; // 182mm content width

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return [220, 118, 54];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function isDarkColor(hex: string): boolean {
  const [r, g, b] = hexToRgb(hex);
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  return lum < 115;
}

function drawPoly(
  doc: jsPDF,
  pts: [number, number][],
  style: "F" | "D" | "FD"
) {
  if (pts.length < 3) return;
  const [sx, sy] = pts[0];
  const deltas: [number, number][] = [];
  for (let i = 1; i < pts.length; i++) {
    deltas.push([pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]]);
  }
  doc.lines(deltas, sx, sy, [1, 1], style, true);
}

function drawArrow(
  doc: jsPDF,
  from: [number, number],
  to: [number, number],
  rgb: [number, number, number] = [226, 93, 59]
) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const len = Math.hypot(dx, dy);
  if (len < 1.5) return;

  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;

  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  doc.setLineWidth(0.45);
  doc.setLineDashPattern([], 0);
  doc.line(from[0], from[1], to[0], to[1]);

  const headLen = 2.0;
  const headW = 1.1;
  doc.setFillColor(rgb[0], rgb[1], rgb[2]);
  drawPoly(
    doc,
    [
      to,
      [to[0] - ux * headLen + nx * headW, to[1] - uy * headLen + ny * headW],
      [to[0] - ux * headLen - nx * headW, to[1] - uy * headLen - ny * headW],
    ],
    "F"
  );
}

function drawScissorIcon(doc: jsPDF, x: number, y: number, scale = 0.8) {
  doc.setLineDashPattern([], 0);
  doc.setDrawColor(40, 40, 40);
  doc.setLineWidth(0.26 * scale);
  doc.circle(x - 1.3 * scale, y - 0.9 * scale, 0.72 * scale, "D");
  doc.circle(x - 1.3 * scale, y + 0.9 * scale, 0.72 * scale, "D");
  doc.line(x - 0.6 * scale, y - 0.55 * scale, x + 2.0 * scale, y + 0.85 * scale);
  doc.line(x - 0.6 * scale, y + 0.55 * scale, x + 2.0 * scale, y - 0.85 * scale);
}

function drawPageFooter(doc: jsPDF, pageNum: number, totalPages: number) {
  const fy = PAGE_H - 10;
  doc.setDrawColor(230, 226, 218);
  doc.setLineWidth(0.2);
  doc.setLineDashPattern([], 0);
  doc.line(M, fy - 4, PAGE_W - M, fy - 4);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(135, 130, 122);
  doc.text("Brought to life by Kami 3D Papercraft Studio", M, fy);
  doc.text(`Page ${pageNum} of ${totalPages}`, PAGE_W - M, fy, {
    align: "right",
  });
}

function drawIsometricDiagramInBox(
  doc: jsPDF,
  model: PapercraftModel,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  activePartIndex?: number
) {
  const diag = buildIsometricDiagram(model, boxW, boxH, activePartIndex);

  // Soft ground shadow ellipse for Cover hero
  if (activePartIndex === undefined && diag.faces.length > 0) {
    doc.setFillColor(242, 239, 232);
    doc.ellipse(boxX + boxW / 2, boxY + boxH * 0.76, boxW * 0.28, boxH * 0.1, "F");
  }

  // Draw depth-sorted 3D isometric faces
  for (const face of diag.faces) {
    const pts: [number, number][] = face.points.map(([px, py]) => [
      boxX + px,
      boxY + py,
    ]);
    const [fr, fg, fb] = hexToRgb(face.fill);
    const [sr, sg, sb] = hexToRgb(face.stroke);
    doc.setFillColor(fr, fg, fb);
    doc.setDrawColor(sr, sg, sb);
    doc.setLineWidth(face.strokeWidth);
    doc.setLineDashPattern([], 0);
    drawPoly(doc, pts, "FD");
  }

  // Draw assembly docking arrow for step cards
  if (diag.arrow) {
    drawArrow(
      doc,
      [boxX + diag.arrow.from[0], boxY + diag.arrow.from[1]],
      [boxX + diag.arrow.to[0], boxY + diag.arrow.to[1]],
      [226, 93, 59]
    );
  }

  // Draw circular/rounded Part Callout Badges (A, B, C...) on Cover hero
  for (const b of diag.badges) {
    const tx = boxX + b.target[0];
    const ty = boxY + b.target[1];
    const bx = boxX + b.badgePos[0];
    const by = boxY + b.badgePos[1];

    doc.setDrawColor(60, 58, 55);
    doc.setLineWidth(0.25);
    doc.line(tx, ty, bx, by);

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(35, 35, 35);
    doc.setLineWidth(0.3);
    doc.circle(bx, by, 2.7, "FD");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(25, 25, 25);
    doc.text(b.letter, bx, by + 0.85, { align: "center" });
  }
}

/**
 * PAGE 1: Cover / Overview Page matching the Kami video manual layout:
 * - Kami logo + "{N} sheets to print, cut and fold"
 * - Model Name + summary sentence
 * - Large 3D Isometric Model Preview with A, B, C... callout badges
 * - 3-Column Footer Grid: "You will need", "Reading the sheets", "Parts"
 */
function renderCoverPage(
  doc: jsPDF,
  model: PapercraftModel,
  totalPages: number
) {
  // Warm editorial off-white page surface
  doc.setFillColor(253, 252, 249);
  doc.rect(0, 0, PAGE_W, PAGE_H, "F");

  let y = 16;

  // Top Brand Row
  doc.setFillColor(226, 93, 59);
  doc.roundedRect(M, y - 4.2, 5.5, 5.5, 1.0, 1.0, "F");
  // Subtle fold line inside orange square
  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(0.35);
  doc.line(M + 1.2, y - 0.2, M + 4.3, y - 2.8);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(28, 28, 28);
  doc.text("kami", M + 7.5, y);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(120, 116, 108);
  doc.text(
    `${model.totalSheets} ${
      model.totalSheets === 1 ? "sheet" : "sheets"
    } to print, cut and fold`,
    PAGE_W - M,
    y,
    { align: "right" }
  );

  y += 16;

  // Model Title & Friendly Summary
  doc.setFont("helvetica", "bold");
  doc.setFontSize(24);
  doc.setTextColor(24, 24, 24);
  doc.text(model.name, M, y);

  y += 7;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.8);
  doc.setTextColor(95, 92, 86);
  const summaryLines = doc.splitTextToSize(model.summary, CW * 0.78) as string[];
  doc.text(summaryLines.slice(0, 2), M, y);

  y += summaryLines.slice(0, 2).length * 4.8 + 4;

  // Center Hero: 3D Isometric Model Preview with Part Callout Badges
  const heroH = 114;
  drawIsometricDiagramInBox(doc, model, M + 8, y, CW - 16, heroH);

  y += heroH + 8;

  // Hairline divider above 3-column guide
  doc.setDrawColor(225, 220, 212);
  doc.setLineWidth(0.25);
  doc.line(M, y, PAGE_W - M, y);
  y += 7;

  // 3-Column Bottom Overview ("You will need" | "Reading the sheets" | "Parts")
  const colGap = 8;
  const colW = (CW - colGap * 2) / 3;
  const c1X = M;
  const c2X = M + colW + colGap;
  const c3X = M + (colW + colGap) * 2;

  // Column 1: You will need
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(26, 26, 26);
  doc.text("You will need", c1X, y);

  const needs = [
    `The ${model.totalSheets} pattern ${
      model.totalSheets === 1 ? "sheet" : "sheets"
    } at the end`,
    `${model.paperWeight} works best`,
    "Scissors or a sharp craft knife",
    "A ruler and empty pen to score folds",
    "White PVA glue or a glue stick",
    `About ${model.estimatedTime} (${model.difficulty})`,
  ];

  let ny = y + 6;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.8);
  doc.setTextColor(75, 73, 68);
  for (const item of needs) {
    const wrapped = doc.splitTextToSize(item, colW - 5) as string[];
    doc.setFillColor(226, 93, 59);
    doc.circle(c1X + 1.2, ny - 1.0, 0.65, "F");
    doc.text(wrapped, c1X + 4, ny);
    ny += wrapped.length * 3.8 + 2.2;
  }

  // Column 2: Reading the sheets
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(26, 26, 26);
  doc.text("Reading the sheets", c2X, y);

  let ry = y + 6;
  const legendRows: {
    kind: "cut" | "mountain" | "valley" | "tab";
    text: string;
  }[] = [
    { kind: "cut", text: "Cut along solid black lines" },
    {
      kind: "mountain",
      text: "Mountain fold — crease on top, fold away from you",
    },
    {
      kind: "valley",
      text: "Valley fold — crease inside, fold towards you",
    },
    {
      kind: "tab",
      text: "Put glue on the grey tabs, tuck inside",
    },
  ];

  for (const row of legendRows) {
    if (row.kind === "cut") {
      doc.setDrawColor(24, 24, 24);
      doc.setLineWidth(0.4);
      doc.setLineDashPattern([], 0);
      doc.line(c2X, ry - 1, c2X + 10, ry - 1);
    } else if (row.kind === "mountain") {
      doc.setDrawColor(24, 24, 24);
      doc.setLineWidth(0.38);
      doc.setLineDashPattern([2.4, 1.4], 0);
      doc.line(c2X, ry - 1, c2X + 10, ry - 1);
      doc.setLineDashPattern([], 0);
    } else if (row.kind === "valley") {
      doc.setDrawColor(43, 91, 132);
      doc.setLineWidth(0.38);
      doc.setLineDashPattern([0.6, 1.3], 0);
      doc.line(c2X, ry - 1, c2X + 10, ry - 1);
      doc.setLineDashPattern([], 0);
    } else {
      doc.setFillColor(228, 226, 220);
      doc.setDrawColor(40, 40, 40);
      doc.setLineWidth(0.25);
      drawPoly(
        doc,
        [
          [c2X + 0.5, ry + 0.6],
          [c2X + 2.0, ry - 2.4],
          [c2X + 8.0, ry - 2.4],
          [c2X + 9.5, ry + 0.6],
        ],
        "FD"
      );
    }

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.6);
    doc.setTextColor(75, 73, 68);
    const wrapped = doc.splitTextToSize(row.text, colW - 13) as string[];
    doc.text(wrapped, c2X + 12.5, ry);
    ry += wrapped.length * 3.6 + 3.2;
  }

  // Column 3: Parts list with colored letter badges
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(26, 26, 26);
  doc.text("Parts", c3X, y);

  let py = y + 5.5;
  const maxFooterLimit = PAGE_H - 17;
  const compactParts = model.parts.length > 8;
  const rowStep = compactParts ? 5.2 : 6.2;

  model.parts.forEach((part) => {
    if (py > maxFooterLimit) return;
    const [cr, cg, cb] = hexToRgb(part.color);
    doc.setFillColor(cr, cg, cb);
    doc.setDrawColor(40, 40, 40);
    doc.setLineWidth(0.18);
    doc.roundedRect(c3X, py - 3.2, 4.2, 4.2, 0.6, 0.6, "FD");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    if (isDarkColor(part.color)) {
      doc.setTextColor(255, 255, 255);
    } else {
      doc.setTextColor(24, 24, 24);
    }
    doc.text(part.letterLabel, c3X + 2.1, py - 0.3, { align: "center" });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.8);
    doc.setTextColor(45, 44, 42);
    doc.text(part.name, c3X + 6.2, py - 0.2);

    py += rowStep;
  });

  drawPageFooter(doc, 1, totalPages);
}

/** Mini vector illustration for Step 01: Print and cut. */
function drawPrintAndCutDiagram(
  doc: jsPDF,
  bx: number,
  by: number,
  bw: number,
  bh: number
) {
  const cx = bx + bw / 2;
  const cy = by + bh / 2;

  // Mini A4 card sheet tilted slightly
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(60, 58, 55);
  doc.setLineWidth(0.3);
  doc.rect(cx - 15, cy - 16, 30, 32, "FD");

  // Mini net inside sheet
  doc.setFillColor(235, 168, 122);
  doc.setDrawColor(30, 30, 30);
  doc.setLineWidth(0.32);
  doc.rect(cx - 7, cy - 6, 14, 10, "FD");
  doc.rect(cx - 7, cy - 12, 14, 6, "FD");
  doc.rect(cx - 7, cy + 4, 14, 6, "FD");

  // Scissors cutting along boundary
  drawScissorIcon(doc, cx + 11, cy - 6, 1.35);
}

/** Mini vector illustration for Step 02: Score and fold. */
function drawScoreAndFoldDiagram(
  doc: jsPDF,
  bx: number,
  by: number,
  bw: number,
  bh: number
) {
  const cx = bx + bw / 2;
  const cy = by + bh / 2 + 2;

  // Isometric flat flap + upturned folded flap
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(35, 35, 35);
  doc.setLineWidth(0.32);
  drawPoly(
    doc,
    [
      [cx - 18, cy + 4],
      [cx, cy + 11],
      [cx + 16, cy + 4],
      [cx - 2, cy - 3],
    ],
    "FD"
  );

  // Upturned flap folding along crease
  doc.setFillColor(242, 237, 228);
  drawPoly(
    doc,
    [
      [cx - 2, cy - 3],
      [cx + 16, cy + 4],
      [cx + 12, cy - 12],
      [cx - 6, cy - 19],
    ],
    "FD"
  );

  // Dashed crease line
  doc.setDrawColor(190, 62, 34);
  doc.setLineWidth(0.4);
  doc.setLineDashPattern([2.0, 1.2], 0);
  doc.line(cx - 2, cy - 3, cx + 16, cy + 4);
  doc.setLineDashPattern([], 0);

  // Fold direction arrow
  drawArrow(doc, [cx + 15, cy - 4], [cx + 5, cy - 10], [226, 93, 59]);
}

interface BuildStepCard {
  stepNumber: number;
  title: string;
  body: string;
  kind: "print-cut" | "score-fold" | "part";
  part?: PapercraftPart;
  partIndex?: number;
}

/**
 * PAGES 2..K: "How to build it" pages (6 cards per page in a 2x3 grid),
 * showing Steps 1 & 2 plus every modular part (A, B, C...) with its steps and visual diagram.
 */
function renderHowToBuildPages(
  doc: jsPDF,
  model: PapercraftModel,
  startPageNum: number,
  totalPages: number
): number {
  const cards: BuildStepCard[] = [
    {
      stepNumber: 1,
      title: "Print and cut",
      body: "Print the pattern sheets at 100% scale on A4 card. Cut cleanly along the solid outer lines, keeping all grey glue tabs attached.",
      kind: "print-cut",
    },
    {
      stepNumber: 2,
      title: "Score and fold",
      body: "Run an empty pen or bone folder along a ruler on every dashed crease line, then pre-fold all creases before adding glue.",
      kind: "score-fold",
    },
    ...model.parts.map((part, idx) => ({
      stepNumber: idx + 3,
      title: part.name,
      body: part.foldSteps.join(" "),
      kind: "part" as const,
      part,
      partIndex: idx,
    })),
  ];

  const cardsPerPage = 6;
  const pageCount = Math.ceil(cards.length / cardsPerPage);

  for (let p = 0; p < pageCount; p++) {
    doc.addPage("a4", "portrait");
    doc.setFillColor(253, 252, 249);
    doc.rect(0, 0, PAGE_W, PAGE_H, "F");

    const curPageNum = startPageNum + p;
    let y = 16;

    // Header bar
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(24, 24, 24);
    doc.text("How to build it", M, y);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(120, 116, 108);
    doc.text(model.name, PAGE_W - M, y, { align: "right" });

    y += 4;
    doc.setDrawColor(225, 220, 212);
    doc.setLineWidth(0.25);
    doc.line(M, y, PAGE_W - M, y);
    y += 6;

    const slice = cards.slice(p * cardsPerPage, (p + 1) * cardsPerPage);
    const colGap = 7;
    const rowGap = 6;
    const cardW = (CW - colGap) / 2;
    const availH = PAGE_H - 18 - y;
    const cardH = (availH - rowGap * 2) / 3;

    slice.forEach((card, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const cx = M + col * (cardW + colGap);
      const cy = y + row * (cardH + rowGap);

      // Step header: number + optional colored part letter badge + title
      let tx = cx;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.2);
      doc.setTextColor(145, 140, 132);
      const numStr = String(card.stepNumber).padStart(2, "0");
      doc.text(numStr, tx, cy + 4);
      tx += 6.5;

      if (card.part) {
        const [pr, pg, pb] = hexToRgb(card.part.color);
        doc.setFillColor(pr, pg, pb);
        doc.setDrawColor(40, 40, 40);
        doc.setLineWidth(0.18);
        doc.roundedRect(tx, cy + 0.5, 4.4, 4.4, 0.7, 0.7, "FD");

        doc.setFont("helvetica", "bold");
        doc.setFontSize(6.8);
        if (isDarkColor(card.part.color)) {
          doc.setTextColor(255, 255, 255);
        } else {
          doc.setTextColor(24, 24, 24);
        }
        doc.text(card.part.letterLabel, tx + 2.2, cy + 3.6, { align: "center" });
        tx += 6.0;
      }

      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.5);
      doc.setTextColor(24, 24, 24);
      doc.text(card.title, tx, cy + 4);

      // Instruction copy
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(85, 82, 76);
      const lines = doc.splitTextToSize(card.body, cardW - 2) as string[];
      const clippedLines = lines.slice(0, 3);
      doc.text(clippedLines, cx, cy + 9);

      // Visual Diagram Stage Box
      const stageTop = cy + 9 + clippedLines.length * 3.3 + 1.8;
      const stageH = Math.max(28, cy + cardH - stageTop);

      doc.setFillColor(247, 244, 237);
      doc.setDrawColor(232, 227, 217);
      doc.setLineWidth(0.2);
      doc.roundedRect(cx, stageTop, cardW, stageH, 2.0, 2.0, "FD");

      if (card.kind === "print-cut") {
        drawPrintAndCutDiagram(doc, cx, stageTop, cardW, stageH);
      } else if (card.kind === "score-fold") {
        drawScoreAndFoldDiagram(doc, cx, stageTop, cardW, stageH);
      } else if (card.partIndex !== undefined) {
        drawIsometricDiagramInBox(
          doc,
          model,
          cx + 2,
          stageTop + 1.5,
          cardW - 4,
          stageH - 3,
          card.partIndex
        );
      }
    });

    drawPageFooter(doc, curPageNum, totalPages);
  }

  return pageCount;
}

/**
 * Renders a coloured 2D unfolded net piece inside a cell on a Pattern Sheet.
 */
function renderColouredNetPiece(
  doc: jsPDF,
  part: PapercraftPart,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  tabOffset: number
): number {
  const net = buildPolyhedralUnfoldedNet(part);

  // Subtle card header tag for part
  const [cr, cg, cb] = hexToRgb(part.color);
  doc.setFillColor(cr, cg, cb);
  doc.setDrawColor(35, 35, 35);
  doc.setLineWidth(0.2);
  doc.roundedRect(boxX + 1, boxY + 1, 5.2, 5.2, 0.8, 0.8, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.2);
  if (isDarkColor(part.color)) {
    doc.setTextColor(255, 255, 255);
  } else {
    doc.setTextColor(24, 24, 24);
  }
  doc.text(part.letterLabel, boxX + 3.6, boxY + 4.5, { align: "center" });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.2);
  doc.setTextColor(28, 28, 28);
  doc.text(part.name, boxX + 8, boxY + 4.6);

  const pad = 5;
  const topOffset = 7.5;
  const availW = boxW - pad * 2;
  const availH = boxH - topOffset - pad;
  const scale = Math.min(availW / net.width, availH / net.height);
  const originX = boxX + (boxW - net.width * scale) / 2;
  const originY = boxY + topOffset + (availH - net.height * scale) / 2;

  const mapPt = (p: Pt2): [number, number] => [
    originX + p[0] * scale,
    originY + p[1] * scale,
  ];

  // 1. Shaded Glue Tabs (light grey flaps with T1, T2...)
  let curTab = tabOffset;
  net.glueTabs.forEach((tab) => {
    curTab += 1;
    const mapped = tab.points.map(mapPt);
    doc.setFillColor(232, 230, 224);
    drawPoly(doc, mapped, "F");

    const tx = mapped.reduce((s, p) => s + p[0], 0) / 4;
    const ty = mapped.reduce((s, p) => s + p[1], 0) / 4;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(5.2);
    doc.setTextColor(65, 65, 65);
    doc.text(`T${curTab}`, tx, ty + 0.9, { align: "center" });
  });

  // 2. Coloured Cardstock Net Panels
  let anyDarkPanel = false;
  net.panels.forEach((panel) => {
    const mapped = panel.points.map(mapPt);
    const [pr, pg, pb] = hexToRgb(panel.fill);
    if (isDarkColor(panel.fill)) anyDarkPanel = true;

    doc.setFillColor(pr, pg, pb);
    drawPoly(doc, mapped, "F");

    const px = mapped.reduce((s, p) => s + p[0], 0) / mapped.length;
    const py = mapped.reduce((s, p) => s + p[1], 0) / mapped.length;

    if (panel.isPrimary) {
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(40, 40, 40);
      doc.setLineWidth(0.2);
      doc.circle(px, py, 2.6, "FD");

      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.8);
      doc.setTextColor(24, 24, 24);
      doc.text(part.letterLabel, px, py + 0.9, { align: "center" });
    } else if (panel.glueHint) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(5.0);
      doc.setTextColor(isDarkColor(panel.fill) ? 235 : 85, isDarkColor(panel.fill) ? 235 : 82, isDarkColor(panel.fill) ? 235 : 75);
      doc.text(panel.glueHint, px, py + 0.8, { align: "center" });
    }
  });

  // 3. Mountain Folds (Dashed)
  doc.setDrawColor(anyDarkPanel ? 165 : 55, anyDarkPanel ? 165 : 52, anyDarkPanel ? 165 : 48);
  doc.setLineWidth(0.28);
  doc.setLineDashPattern([2.4, 1.5], 0);
  net.mountainFolds.forEach(([a, b]) => {
    const [x1, y1] = mapPt(a);
    const [x2, y2] = mapPt(b);
    doc.line(x1, y1, x2, y2);
  });

  // 4. Valley Folds (Dotted)
  doc.setDrawColor(43, 91, 132);
  doc.setLineDashPattern([0.7, 1.5], 0);
  net.valleyFolds.forEach(([a, b]) => {
    const [x1, y1] = mapPt(a);
    const [x2, y2] = mapPt(b);
    doc.line(x1, y1, x2, y2);
  });

  // 5. Outer Solid Cut Lines + Scissor Marker
  doc.setLineDashPattern([], 0);
  doc.setDrawColor(18, 18, 18);
  doc.setLineWidth(0.38);
  net.cutSegments.forEach(([a, b]) => {
    const [x1, y1] = mapPt(a);
    const [x2, y2] = mapPt(b);
    doc.line(x1, y1, x2, y2);
  });

  const [sx, sy] = mapPt(net.scissorHint);
  drawScissorIcon(doc, sx - 2.2, sy - 2.0, 0.72);

  return curTab;
}

/**
 * PAGES (K+1)..Total: Clean Printable 2D Cut & Fold Pattern Sheets (10mm safe print margin).
 */
function renderPatternSheets(
  doc: jsPDF,
  model: PapercraftModel,
  startPageNum: number,
  totalPages: number
) {
  const safeM = 10;
  const safeW = PAGE_W - safeM * 2;
  let runningTab = 0;

  for (let s = 1; s <= model.totalSheets; s++) {
    doc.addPage("a4", "portrait");
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, PAGE_W, PAGE_H, "F");

    const curPageNum = startPageNum + s - 1;
    const sheetParts = model.parts.filter((p) => p.sheetNumber === s);

    // Top Cut-Sheet Header
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(24, 24, 24);
    doc.text(
      `${model.name} — Sheet ${s} of ${model.totalSheets}`,
      safeM,
      safeM + 4.5
    );

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(115, 112, 105);
    doc.text(
      "Print at 100% actual size · Cut solid lines · Score & fold dashed lines · Glue grey tabs",
      PAGE_W - safeM,
      safeM + 4.5,
      { align: "right" }
    );

    doc.setDrawColor(225, 222, 215);
    doc.setLineWidth(0.22);
    doc.line(safeM, safeM + 7, PAGE_W - safeM, safeM + 7);

    const gridTop = safeM + 10;
    const gridBottom = PAGE_H - 16;
    const availH = gridBottom - gridTop;

    if (sheetParts.length <= 2) {
      const gap = 5;
      const cellH =
        sheetParts.length === 1 ? availH : (availH - gap) / 2;
      sheetParts.forEach((part, idx) => {
        runningTab = renderColouredNetPiece(
          doc,
          part,
          safeM,
          gridTop + idx * (cellH + gap),
          safeW,
          cellH,
          runningTab
        );
      });
    } else {
      // 2x2 Grid for up to 4 modular parts per sheet
      const colGap = 5;
      const rowGap = 5;
      const cols = 2;
      const rows = Math.ceil(sheetParts.length / cols);
      const cellW = (safeW - colGap) / cols;
      const cellH = (availH - rowGap * (rows - 1)) / rows;

      sheetParts.forEach((part, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        runningTab = renderColouredNetPiece(
          doc,
          part,
          safeM + col * (cellW + colGap),
          gridTop + row * (cellH + rowGap),
          cellW,
          cellH,
          runningTab
        );
      });
    }

    drawPageFooter(doc, curPageNum, totalPages);
  }
}

/**
 * Exports all pages into ONE single combined A4 PDF file at once (`doc.save(...)`):
 * - Page 1: Cover & Overview (Model preview with badges, You will need, Reading the sheets, Parts)
 * - Pages 2..K: "How to build it" step-by-step pages with visual isometric diagrams for each part
 * - Pages (K+1)..Total: Coloured 2D Cut & Fold Pattern Sheets
 */
export function downloadPapercraftManualPdf(model: PapercraftModel): string {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const totalStepCards = 2 + model.parts.length;
  const howToBuildPages = Math.ceil(totalStepCards / 6);
  const totalPages = 1 + howToBuildPages + model.totalSheets;

  // 1. Cover / Overview Page
  renderCoverPage(doc, model, totalPages);

  // 2. "How to build it" Pages
  renderHowToBuildPages(doc, model, 2, totalPages);

  // 3. Printable Cut & Fold Pattern Sheets
  renderPatternSheets(doc, model, 2 + howToBuildPages, totalPages);

  const slug = model.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const fileName = `${slug || "kami"}-papercraft-manual.pdf`;

  doc.save(fileName);
  return fileName;
}
