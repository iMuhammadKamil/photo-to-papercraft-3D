import { PapercraftPart } from "@/types/papercraft";

export type Pt2 = [number, number];

export interface UnfoldedPanel {
  id: string;
  points: Pt2[];
  fill: string;
  label?: string;
  glueHint?: string; // e.g. "glue B here"
  isPrimary?: boolean;
}

export interface UnfoldedGlueTab {
  id: string;
  label: string; // e.g. "T1", "T2"
  points: [Pt2, Pt2, Pt2, Pt2];
  seam: [Pt2, Pt2];
}

export interface UnfoldedNet2D {
  width: number;
  height: number;
  realWidthMm: number;
  realHeightMm: number;
  panels: UnfoldedPanel[];
  cutSegments: [Pt2, Pt2][];
  mountainFolds: [Pt2, Pt2][];
  valleyFolds: [Pt2, Pt2][];
  glueTabs: UnfoldedGlueTab[];
  scissorHint: Pt2;
}

function ptKey(p: Pt2): string {
  return `${Math.round(p[0] * 10)}_${Math.round(p[1] * 10)}`;
}

function edgeKey(a: Pt2, b: Pt2): string {
  const ka = ptKey(a);
  const kb = ptKey(b);
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

function computeCentroid(pts: Pt2[]): Pt2 {
  const sx = pts.reduce((s, p) => s + p[0], 0);
  const sy = pts.reduce((s, p) => s + p[1], 0);
  return [sx / pts.length, sy / pts.length];
}

function makeTrapezoidTab(
  a: Pt2,
  b: Pt2,
  panelCentroid: Pt2,
  depth = 10,
  insetRatio = 0.18
): [Pt2, Pt2, Pt2, Pt2] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.max(0.001, Math.hypot(dx, dy));
  const ux = dx / len;
  const uy = dy / len;

  let nx = -uy;
  let ny = ux;
  const midX = (a[0] + b[0]) / 2;
  const midY = (a[1] + b[1]) / 2;
  if (nx * (midX - panelCentroid[0]) + ny * (midY - panelCentroid[1]) < 0) {
    nx = -nx;
    ny = -ny;
  }

  const inset = Math.min(len * insetRatio, depth * 0.7);
  const outerA: Pt2 = [
    a[0] + ux * inset + nx * depth,
    a[1] + uy * inset + ny * depth,
  ];
  const outerB: Pt2 = [
    b[0] - ux * inset + nx * depth,
    b[1] - uy * inset + ny * depth,
  ];

  return [a, outerA, outerB, b];
}

function attachQuadOnEdge(
  a: Pt2,
  b: Pt2,
  parentCentroid: Pt2,
  depth: number,
  taperRatio = 1
): Pt2[] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.max(0.001, Math.hypot(dx, dy));
  const ux = dx / len;
  const uy = dy / len;

  let nx = -uy;
  let ny = ux;
  const midX = (a[0] + b[0]) / 2;
  const midY = (a[1] + b[1]) / 2;
  if (nx * (midX - parentCentroid[0]) + ny * (midY - parentCentroid[1]) < 0) {
    nx = -nx;
    ny = -ny;
  }

  const inset = (len * (1 - taperRatio)) / 2;
  const c: Pt2 = [
    b[0] - ux * inset + nx * depth,
    b[1] - uy * inset + ny * depth,
  ];
  const d: Pt2 = [
    a[0] + ux * inset + nx * depth,
    a[1] + uy * inset + ny * depth,
  ];
  return [a, b, c, d];
}

function attachTriangleOnEdge(
  a: Pt2,
  b: Pt2,
  parentCentroid: Pt2,
  height: number
): Pt2[] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.max(0.001, Math.hypot(dx, dy));
  const ux = dx / len;
  const uy = dy / len;

  let nx = -uy;
  let ny = ux;
  const midX = (a[0] + b[0]) / 2;
  const midY = (a[1] + b[1]) / 2;
  if (nx * (midX - parentCentroid[0]) + ny * (midY - parentCentroid[1]) < 0) {
    nx = -nx;
    ny = -ny;
  }

  const apex: Pt2 = [midX + nx * height, midY + ny * height];
  return [a, b, apex];
}

function regularPolygon(
  cx: number,
  cy: number,
  sides: number,
  rx: number,
  ry: number,
  startAngle = -Math.PI / 2
): Pt2[] {
  const pts: Pt2[] = [];
  for (let i = 0; i < sides; i++) {
    const a = startAngle + (i / sides) * Math.PI * 2;
    pts.push([
      Number((cx + Math.cos(a) * rx).toFixed(2)),
      Number((cy + Math.sin(a) * ry).toFixed(2)),
    ]);
  }
  return pts;
}

function finalizeNet(
  panels: UnfoldedPanel[],
  tabSpecs: { panelId: string; edgeIndex: number; depth?: number }[],
  valleyEdgeKeys: Set<string>,
  realWidthMm: number,
  realHeightMm: number
): UnfoldedNet2D {
  interface EdgeEntry {
    a: Pt2;
    b: Pt2;
    panelId: string;
    edgeIndex: number;
    centroid: Pt2;
    count: number;
  }

  const edgeMap = new Map<string, EdgeEntry>();

  for (const panel of panels) {
    const centroid = computeCentroid(panel.points);
    const n = panel.points.length;
    for (let i = 0; i < n; i++) {
      const a = panel.points[i];
      const b = panel.points[(i + 1) % n];
      const key = edgeKey(a, b);
      const existing = edgeMap.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        edgeMap.set(key, {
          a,
          b,
          panelId: panel.id,
          edgeIndex: i,
          centroid,
          count: 1,
        });
      }
    }
  }

  const glueTabs: UnfoldedGlueTab[] = [];
  const tabbedEdgeKeys = new Set<string>();

  tabSpecs.forEach((spec, idx) => {
    const panel = panels.find((p) => p.id === spec.panelId);
    if (!panel) return;
    const n = panel.points.length;
    const a = panel.points[spec.edgeIndex % n];
    const b = panel.points[(spec.edgeIndex + 1) % n];
    const key = edgeKey(a, b);
    const entry = edgeMap.get(key);
    if (!entry || entry.count > 1) return;

    tabbedEdgeKeys.add(key);
    const centroid = computeCentroid(panel.points);
    const quad = makeTrapezoidTab(a, b, centroid, spec.depth ?? 9.0);
    glueTabs.push({
      id: `tab-${idx + 1}`,
      label: `T${idx + 1}`,
      points: quad,
      seam: [a, b],
    });
  });

  const cutSegments: [Pt2, Pt2][] = [];
  const mountainFolds: [Pt2, Pt2][] = [];
  const valleyFolds: [Pt2, Pt2][] = [];

  for (const [key, entry] of edgeMap.entries()) {
    if (entry.count > 1) {
      if (valleyEdgeKeys.has(key)) {
        valleyFolds.push([entry.a, entry.b]);
      } else {
        mountainFolds.push([entry.a, entry.b]);
      }
    } else if (tabbedEdgeKeys.has(key)) {
      mountainFolds.push([entry.a, entry.b]);
    } else {
      cutSegments.push([entry.a, entry.b]);
    }
  }

  for (const tab of glueTabs) {
    const [p0, p1, p2, p3] = tab.points;
    cutSegments.push([p0, p1], [p1, p2], [p2, p3]);
  }

  const allPts: Pt2[] = [
    ...panels.flatMap((p) => p.points),
    ...glueTabs.flatMap((t) => t.points),
  ];

  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const [x, y] of allPts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  const pad = 10;
  const shiftX = pad - minX;
  const shiftY = pad - minY;
  const shiftPt = (p: Pt2): Pt2 => [p[0] + shiftX, p[1] + shiftY];

  return {
    width: Math.max(110, maxX - minX + pad * 2),
    height: Math.max(95, maxY - minY + pad * 2),
    realWidthMm,
    realHeightMm,
    panels: panels.map((p) => ({
      ...p,
      points: p.points.map(shiftPt),
    })),
    cutSegments: cutSegments.map(([a, b]) => [shiftPt(a), shiftPt(b)]),
    mountainFolds: mountainFolds.map(([a, b]) => [shiftPt(a), shiftPt(b)]),
    valleyFolds: valleyFolds.map(([a, b]) => [shiftPt(a), shiftPt(b)]),
    glueTabs: glueTabs.map((t) => ({
      ...t,
      points: t.points.map(shiftPt) as [Pt2, Pt2, Pt2, Pt2],
      seam: [shiftPt(t.seam[0]), shiftPt(t.seam[1])] as [Pt2, Pt2],
    })),
    scissorHint: shiftPt(cutSegments[0]?.[0] ?? [minX, minY]),
  };
}

export function buildPolyhedralUnfoldedNet(part: PapercraftPart): UnfoldedNet2D {
  const letter = part.letterLabel;
  const nameLower = part.name.toLowerCase();
  const mainCol = part.color || "#DC7636";
  const accentCol = part.accentColor || "#F6EFE4";
  const realW = Math.round(part.dimensions.width * 100);
  const realH = Math.round(part.dimensions.depth * 100);

  // 1a. SINGLE EAR: Single Origami Kite / Diamond Unfolding
  if (part.role === "ear-left" || part.role === "ear-right") {
    const base: Pt2[] = [
      [84, 76],
      [116, 76],
      [112, 92],
      [88, 92],
    ];
    const cBase = computeCentroid(base);
    const innerTri = attachTriangleOnEdge(base[0], base[1], cBase, 46);
    const outerTri = attachTriangleOnEdge(base[2], base[3], cBase, 46);
    const leftBevel = attachQuadOnEdge(base[3], base[0], cBase, 16, 0.72);
    const rightBevel = attachQuadOnEdge(base[1], base[2], cBase, 16, 0.72);
    const panels: UnfoldedPanel[] = [
      { id: "base", points: base, fill: mainCol, label: letter, isPrimary: true },
      { id: "in", points: innerTri, fill: accentCol },
      { id: "out", points: outerTri, fill: mainCol },
      { id: "l", points: leftBevel, fill: mainCol },
      { id: "r", points: rightBevel, fill: mainCol },
    ];
    return finalizeNet(
      panels,
      [
        { panelId: "in", edgeIndex: 1, depth: 7.5 },
        { panelId: "out", edgeIndex: 2, depth: 7.5 },
      ],
      new Set([edgeKey(base[0], base[1])]),
      Math.max(38, realW),
      Math.max(52, realH)
    );
  }

  // 1b. PAIRED EARS: Paired Origami Kite / Diamond Unfoldings
  if (part.shapeType === "ear-pair" || nameLower.includes("ears")) {
    const buildEar = (prefix: string, ox: number, oy: number): UnfoldedPanel[] => {
      const base: Pt2[] = [
        [ox - 16, oy],
        [ox + 16, oy],
        [ox + 12, oy + 14],
        [ox - 12, oy + 14],
      ];
      const cBase = computeCentroid(base);
      const innerTri = attachTriangleOnEdge(base[0], base[1], cBase, 42);
      const outerTri = attachTriangleOnEdge(base[2], base[3], cBase, 42);
      const leftBevel = attachQuadOnEdge(base[3], base[0], cBase, 14, 0.72);
      const rightBevel = attachQuadOnEdge(base[1], base[2], cBase, 14, 0.72);
      return [
        { id: `${prefix}-base`, points: base, fill: mainCol, label: prefix, isPrimary: prefix === `${letter}L` },
        { id: `${prefix}-in`, points: innerTri, fill: accentCol },
        { id: `${prefix}-out`, points: outerTri, fill: mainCol },
        { id: `${prefix}-l`, points: leftBevel, fill: mainCol },
        { id: `${prefix}-r`, points: rightBevel, fill: mainCol },
      ];
    };

    const panels = [...buildEar(`${letter}L`, 45, 70), ...buildEar(`${letter}R`, 145, 70)];
    const valley = new Set<string>([
      edgeKey(panels[0].points[0], panels[0].points[1]),
      edgeKey(panels[5].points[0], panels[5].points[1]),
    ]);

    return finalizeNet(
      panels,
      [
        { panelId: `${letter}L-in`, edgeIndex: 1, depth: 7 },
        { panelId: `${letter}L-out`, edgeIndex: 2, depth: 7 },
        { panelId: `${letter}R-in`, edgeIndex: 1, depth: 7 },
        { panelId: `${letter}R-out`, edgeIndex: 2, depth: 7 },
      ],
      valley,
      Math.max(85, realW),
      Math.max(60, realH)
    );
  }

  // 2. HEAD: Pentagonal Crown + Connected Cheek & Forehead Facets
  if (nameLower.includes("head") || nameLower.includes("cranium")) {
    const pent = regularPolygon(100, 100, 5, 32, 30, -Math.PI / 2);
    const cPent = computeCentroid(pent);
    const crown = attachQuadOnEdge(pent[0], pent[1], cPent, 28, 0.76);
    const cheekR = attachQuadOnEdge(pent[1], pent[2], cPent, 28, 0.74);
    const chin = attachQuadOnEdge(pent[2], pent[3], cPent, 26, 0.72);
    const cheekL = attachQuadOnEdge(pent[3], pent[4], cPent, 28, 0.74);
    const brow = attachQuadOnEdge(pent[4], pent[0], cPent, 28, 0.76);
    const occiput = attachQuadOnEdge(crown[2], crown[3], computeCentroid(crown), 24, 0.85);

    const panels: UnfoldedPanel[] = [
      { id: "core", points: pent, fill: accentCol, label: letter, glueHint: "glue C here", isPrimary: true },
      { id: "crown", points: crown, fill: mainCol },
      { id: "cheek-r", points: cheekR, fill: mainCol },
      { id: "chin", points: chin, fill: accentCol },
      { id: "cheek-l", points: cheekL, fill: mainCol },
      { id: "brow", points: brow, fill: mainCol },
      { id: "occiput", points: occiput, fill: mainCol },
    ];

    return finalizeNet(
      panels,
      [
        { panelId: "crown", edgeIndex: 1, depth: 8 },
        { panelId: "cheek-r", edgeIndex: 2, depth: 8 },
        { panelId: "chin", edgeIndex: 2, depth: 8 },
        { panelId: "cheek-l", edgeIndex: 2, depth: 8 },
        { panelId: "occiput", edgeIndex: 2, depth: 8 },
      ],
      new Set([edgeKey(crown[2], crown[3])]),
      Math.max(95, realW),
      Math.max(85, realH)
    );
  }

  // 3. BODY TORSO: Elongated Hexagonal Belly + Tapered Flanks, Chest & Saddle
  if (nameLower.includes("body") || nameLower.includes("torso")) {
    const hex: Pt2[] = [
      [82, 72],
      [118, 72],
      [126, 100],
      [118, 128],
      [82, 128],
      [74, 100],
    ];
    const cHex = computeCentroid(hex);
    const chest = attachQuadOnEdge(hex[0], hex[1], cHex, 30, 0.78);
    const flankRF = attachQuadOnEdge(hex[1], hex[2], cHex, 26, 0.84);
    const flankRB = attachQuadOnEdge(hex[2], hex[3], cHex, 26, 0.84);
    const rump = attachQuadOnEdge(hex[3], hex[4], cHex, 30, 0.78);
    const flankLB = attachQuadOnEdge(hex[4], hex[5], cHex, 26, 0.84);
    const flankLF = attachQuadOnEdge(hex[5], hex[0], cHex, 26, 0.84);
    const saddle = attachQuadOnEdge(chest[2], chest[3], computeCentroid(chest), 38, 0.94);

    const panels: UnfoldedPanel[] = [
      { id: "belly", points: hex, fill: accentCol, label: letter, isPrimary: true },
      { id: "chest", points: chest, fill: accentCol, glueHint: "glue B here" },
      { id: "flank-rf", points: flankRF, fill: mainCol },
      { id: "flank-rb", points: flankRB, fill: mainCol },
      { id: "rump", points: rump, fill: mainCol },
      { id: "flank-lb", points: flankLB, fill: mainCol },
      { id: "flank-lf", points: flankLF, fill: mainCol },
      { id: "saddle", points: saddle, fill: mainCol },
    ];

    return finalizeNet(
      panels,
      [
        { panelId: "saddle", edgeIndex: 2, depth: 8.5 },
        { panelId: "flank-rf", edgeIndex: 2, depth: 7.5 },
        { panelId: "flank-rb", edgeIndex: 2, depth: 7.5 },
        { panelId: "rump", edgeIndex: 2, depth: 8.5 },
        { panelId: "flank-lb", edgeIndex: 2, depth: 7.5 },
        { panelId: "flank-lf", edgeIndex: 2, depth: 7.5 },
      ],
      new Set([edgeKey(chest[2], chest[3])]),
      Math.max(105, realW),
      Math.max(140, realH)
    );
  }

  // 4a. SINGLE PAW / LEG: Single 4-Sided Tapered Paw Prism
  if (part.role.startsWith("leg-")) {
    const base = regularPolygon(100, 100, 4, 22, 22, Math.PI / 4);
    const c = computeCentroid(base);
    const f = attachQuadOnEdge(base[0], base[1], c, 28, 0.84);
    const r = attachQuadOnEdge(base[1], base[2], c, 28, 0.84);
    const b = attachQuadOnEdge(base[2], base[3], c, 28, 0.84);
    const l = attachQuadOnEdge(base[3], base[0], c, 28, 0.84);
    const top = attachQuadOnEdge(f[2], f[3], computeCentroid(f), 26, 0.95);
    const panels: UnfoldedPanel[] = [
      { id: "pad", points: base, fill: mainCol, label: letter, isPrimary: true },
      { id: "f", points: f, fill: mainCol },
      { id: "r", points: r, fill: mainCol },
      { id: "b", points: b, fill: mainCol },
      { id: "l", points: l, fill: mainCol },
      { id: "top", points: top, fill: accentCol },
    ];
    return finalizeNet(
      panels,
      [
        { panelId: "top", edgeIndex: 2, depth: 7 },
        { panelId: "r", edgeIndex: 2, depth: 7 },
        { panelId: "l", edgeIndex: 2, depth: 7 },
      ],
      new Set([edgeKey(f[2], f[3])]),
      Math.max(32, realW),
      Math.max(38, realH)
    );
  }

  // 4b. LEGS / PAWS: 4 Tapered Polyhedral Paw Prisms in a 2x2 Layout
  if (part.shapeType === "legs" || nameLower.includes("legs") || nameLower.includes("paws")) {
    const buildPaw = (prefix: string, cx: number, cy: number): UnfoldedPanel[] => {
      const base = regularPolygon(cx, cy, 4, 14, 14, Math.PI / 4);
      const c = computeCentroid(base);
      const f = attachQuadOnEdge(base[0], base[1], c, 18, 0.82);
      const r = attachQuadOnEdge(base[1], base[2], c, 18, 0.82);
      const b = attachQuadOnEdge(base[2], base[3], c, 18, 0.82);
      const l = attachQuadOnEdge(base[3], base[0], c, 18, 0.82);
      return [
        { id: `${prefix}-pad`, points: base, fill: mainCol, label: prefix, isPrimary: prefix === `${letter}1` },
        { id: `${prefix}-f`, points: f, fill: mainCol },
        { id: `${prefix}-r`, points: r, fill: mainCol },
        { id: `${prefix}-b`, points: b, fill: mainCol },
        { id: `${prefix}-l`, points: l, fill: mainCol },
      ];
    };

    const panels = [
      ...buildPaw(`${letter}1`, 55, 55),
      ...buildPaw(`${letter}2`, 145, 55),
      ...buildPaw(`${letter}3`, 55, 140),
      ...buildPaw(`${letter}4`, 145, 140),
    ];

    return finalizeNet(
      panels,
      [
        { panelId: `${letter}1-f`, edgeIndex: 2, depth: 6.5 },
        { panelId: `${letter}2-f`, edgeIndex: 2, depth: 6.5 },
        { panelId: `${letter}3-f`, edgeIndex: 2, depth: 6.5 },
        { panelId: `${letter}4-f`, edgeIndex: 2, depth: 6.5 },
      ],
      new Set(),
      Math.max(80, realW),
      Math.max(115, realH)
    );
  }

  // 5. SNOUT / TAIL / STAND / ACCENT: Tapered Hexagonal Wedge Net
  const hexCenter = regularPolygon(100, 105, 6, 26, 26, 0);
  const cHex = computeCentroid(hexCenter);
  const panels: UnfoldedPanel[] = [
    { id: "core", points: hexCenter, fill: accentCol, label: letter, isPrimary: true },
  ];
  for (let i = 0; i < 6; i++) {
    panels.push({
      id: `f${i + 1}`,
      points: attachQuadOnEdge(hexCenter[i], hexCenter[(i + 1) % 6], cHex, 24, 0.72),
      fill: mainCol,
    });
  }

  return finalizeNet(
    panels,
    [
      { panelId: "f1", edgeIndex: 2, depth: 7.5 },
      { panelId: "f2", edgeIndex: 2, depth: 7.5 },
      { panelId: "f4", edgeIndex: 2, depth: 7.5 },
      { panelId: "f5", edgeIndex: 2, depth: 7.5 },
    ],
    new Set([edgeKey(hexCenter[0], hexCenter[1])]),
    Math.max(42, realW),
    Math.max(42, realH)
  );
}
