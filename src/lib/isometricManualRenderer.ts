import { PapercraftModel, PapercraftPart } from "@/types/papercraft";

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

export interface ProjectedFace {
  points: Vec2[];
  fill: string;
  stroke: string;
  strokeWidth: number;
  isGhost: boolean;
  depth: number;
}

export interface ProjectedBadge {
  letter: string;
  color: string;
  target: Vec2;
  badgePos: Vec2;
}

export interface ProjectedArrow {
  from: Vec2;
  to: Vec2;
}

export interface IsometricDiagram {
  width: number;
  height: number;
  faces: ProjectedFace[];
  badges: ProjectedBadge[];
  arrow?: ProjectedArrow;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return [220, 118, 54];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const c = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

function shadeHex(hex: string, factor: number): string {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(r * factor, g * factor, b * factor);
}

// Orthonormal 3/4 isometric camera basis looking from (+3.6, +2.5, +4.2) toward origin
const CAM_DIR: Vec3 = (() => {
  const vx = 3.6,
    vy = 2.5,
    vz = 4.2;
  const len = Math.hypot(vx, vy, vz);
  return [vx / len, vy / len, vz / len];
})();

const CAM_RIGHT: Vec3 = (() => {
  const rx = CAM_DIR[2];
  const ry = 0;
  const rz = -CAM_DIR[0];
  const len = Math.hypot(rx, ry, rz);
  return [rx / len, ry / len, rz / len];
})();

const CAM_UP: Vec3 = (() => {
  const ux = CAM_DIR[1] * CAM_RIGHT[2] - CAM_DIR[2] * CAM_RIGHT[1];
  const uy = CAM_DIR[2] * CAM_RIGHT[0] - CAM_DIR[0] * CAM_RIGHT[2];
  const uz = CAM_DIR[0] * CAM_RIGHT[1] - CAM_DIR[1] * CAM_RIGHT[0];
  const len = Math.hypot(ux, uy, uz);
  return [ux / len, uy / len, uz / len];
})();

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function rotateEulerXYZ(p: Vec3, [rx, ry, rz]: Vec3): Vec3 {
  let [x, y, z] = p;
  if (Math.abs(rx) > 1e-5) {
    const c = Math.cos(rx),
      s = Math.sin(rx);
    const ny = y * c - z * s;
    const nz = y * s + z * c;
    y = ny;
    z = nz;
  }
  if (Math.abs(ry) > 1e-5) {
    const c = Math.cos(ry),
      s = Math.sin(ry);
    const nx = x * c + z * s;
    const nz = -x * s + z * c;
    x = nx;
    z = nz;
  }
  if (Math.abs(rz) > 1e-5) {
    const c = Math.cos(rz),
      s = Math.sin(rz);
    const nx = x * c - y * s;
    const ny = x * s + y * c;
    x = nx;
    y = ny;
  }
  return [x, y, z];
}

function transformVerts(verts: Vec3[], rot: Vec3, pos: Vec3): Vec3[] {
  return verts.map((v) => {
    const r = rotateEulerXYZ(v, rot);
    return [r[0] + pos[0], r[1] + pos[1], r[2] + pos[2]];
  });
}

function projectPoint(p: Vec3): { pt: Vec2; depth: number } {
  const sx = dot3(p, CAM_RIGHT);
  const sy = -dot3(p, CAM_UP);
  const depth = dot3(p, CAM_DIR);
  return { pt: [sx, sy], depth };
}

interface RawFace3D {
  verts: Vec3[];
  color: string;
  depthBias?: number;
}

/** Builds 6 local-space faces of a tapered frustum with base at y=0, rotated & translated into world space. */
function makeFrustumFaces(
  pos: Vec3,
  rot: Vec3,
  [w, h, d]: Vec3,
  mainCol: string,
  frontCol: string,
  taperX = 0.84,
  taperZ = 0.88
): RawFace3D[] {
  const hw0 = w / 2;
  const hd0 = d / 2;
  const hw1 = (w * taperX) / 2;
  const hd1 = (d * taperZ) / 2;

  const bFL: Vec3 = [-hw0, 0, hd0];
  const bFR: Vec3 = [hw0, 0, hd0];
  const bBR: Vec3 = [hw0, 0, -hd0];
  const bBL: Vec3 = [-hw0, 0, -hd0];

  const tFL: Vec3 = [-hw1, h, hd1];
  const tFR: Vec3 = [hw1, h, hd1];
  const tBR: Vec3 = [hw1, h, -hd1];
  const tBL: Vec3 = [-hw1, h, -hd1];

  return [
    { verts: transformVerts([bBL, bBR, bFR, bFL], rot, pos), color: shadeHex(mainCol, 0.72) },
    { verts: transformVerts([bBL, bBR, tBR, tBL], rot, pos), color: shadeHex(mainCol, 0.8) },
    { verts: transformVerts([bFL, bBL, tBL, tFL], rot, pos), color: shadeHex(mainCol, 0.86) },
    { verts: transformVerts([bFR, bBR, tBR, tFR], rot, pos), color: shadeHex(mainCol, 0.91) },
    { verts: transformVerts([bFL, bFR, tFR, tFL], rot, pos), color: shadeHex(frontCol, 0.98) },
    { verts: transformVerts([tFL, tFR, tBR, tBL], rot, pos), color: shadeHex(mainCol, 1.05) },
  ];
}

/** Builds a 4-sided pyramid ear wedge with inset inner-ear hollow facet! */
function makeEarPyramidFaces(
  pos: Vec3,
  rot: Vec3,
  [w, h, d]: Vec3,
  outerCol: string,
  innerCol: string
): RawFace3D[] {
  const hw = w / 2;
  const hd = d / 2;
  const bFL: Vec3 = [-hw, 0, hd];
  const bFR: Vec3 = [hw, 0, hd];
  const bBR: Vec3 = [hw, 0, -hd];
  const bBL: Vec3 = [-hw, 0, -hd];
  const apex: Vec3 = [0, h, 0];

  // Inset inner-ear pink/buff hollow slightly proud of front facet
  const iFL: Vec3 = [-hw * 0.56, h * 0.08, hd * 0.94 + 0.01];
  const iFR: Vec3 = [hw * 0.56, h * 0.08, hd * 0.94 + 0.01];
  const iApex: Vec3 = [0, h * 0.78, hd * 0.22 + 0.01];

  return [
    { verts: transformVerts([bBL, bBR, apex], rot, pos), color: shadeHex(outerCol, 0.85) },
    { verts: transformVerts([bFL, bBL, apex], rot, pos), color: shadeHex(outerCol, 0.9) },
    { verts: transformVerts([bFR, bBR, apex], rot, pos), color: shadeHex(outerCol, 0.92) },
    { verts: transformVerts([bFL, bFR, apex], rot, pos), color: shadeHex(outerCol, 0.98) },
    {
      verts: transformVerts([iFL, iFR, iApex], rot, pos),
      color: innerCol,
      depthBias: 0.03,
    },
  ];
}

function getPart3DFacesAndAnchor(
  part: PapercraftPart,
  offset: Vec3 = [0, 0, 0]
): { faces: RawFace3D[]; anchor: Vec3 } {
  const pos: Vec3 = [
    part.assembledPosition[0] + offset[0],
    part.assembledPosition[1] + offset[1],
    part.assembledPosition[2] + offset[2],
  ];
  const rot: Vec3 = part.assembledRotation;
  const { width: w, height: h, depth: d } = part.dimensions;
  const [tx, tz] = part.taper ?? [0.84, 0.88];
  const main = part.color;
  const accent = part.accentColor;

  if (part.role === "ear-left" || part.role === "ear-right") {
    const basePos: Vec3 = [pos[0], pos[1] - 0.05, pos[2]];
    return {
      faces: makeEarPyramidFaces(basePos, rot, [w, h, d], main, accent),
      anchor: [pos[0], pos[1] + h * 0.55, pos[2]],
    };
  }

  if (part.role === "ears" || part.shapeType === "ear-pair") {
    const earW = Math.min(0.32, w * 0.36);
    const earH = Math.max(0.38, h);
    const earD = Math.max(0.18, d);
    const baseY = pos[1] - 0.06;
    const leftFaces = makeEarPyramidFaces(
      [pos[0] - w * 0.32, baseY, pos[2]],
      rot,
      [earW, earH, earD],
      main,
      accent
    );
    const rightFaces = makeEarPyramidFaces(
      [pos[0] + w * 0.32, baseY, pos[2]],
      rot,
      [earW, earH, earD],
      main,
      accent
    );
    return {
      faces: [...leftFaces, ...rightFaces],
      anchor: [pos[0] + w * 0.32, baseY + earH * 0.65, pos[2]],
    };
  }

  if (part.role === "legs" || part.shapeType === "legs") {
    const legH = Math.max(0.3, h);
    const corners: [number, number][] = [
      [-w * 0.33, d * 0.35],
      [w * 0.33, d * 0.35],
      [-w * 0.33, -d * 0.35],
      [w * 0.33, -d * 0.35],
    ];
    const faces = corners.flatMap(([ox, oz]) =>
      makeFrustumFaces(
        [pos[0] + ox, pos[1], pos[2] + oz],
        [0, 0, 0],
        [0.22, legH, 0.24],
        main,
        main,
        0.86,
        0.86
      )
    );
    return {
      faces,
      anchor: [pos[0] + w * 0.35, pos[1] + legH * 0.4, pos[2] + d * 0.35],
    };
  }

  if (part.role === "snout") {
    const muzzle = makeFrustumFaces(pos, rot, [w, h, d * 0.85], main, main, tx, tz);
    const noseCap = makeFrustumFaces(
      [pos[0], pos[1] + h * 0.32, pos[2] + d * 0.44],
      rot,
      [w * 0.42, h * 0.42, d * 0.22],
      accent,
      accent,
      0.75,
      0.75
    );
    return {
      faces: [
        ...muzzle,
        ...noseCap.map((f) => ({ ...f, depthBias: 0.04 })),
      ],
      anchor: [pos[0], pos[1] + h * 0.5, pos[2] + d * 0.45],
    };
  }

  if (part.role === "head") {
    const headBox = makeFrustumFaces(pos, rot, [w, h, d], main, main, tx, tz);
    // Add crisp expressive eyes + lower cheek/blaze patch on the front of the isometric head!
    const zFront = d * 0.46;
    const eyeY = h * 0.56;
    const eyeX = w * 0.22;
    const ew = 0.045;
    const eh = 0.048;
    const eyeColor = main.startsWith("#2") ? "#9CD674" : "#1B1918";

    const maskQuad: RawFace3D = {
      verts: transformVerts(
        [
          [-w * 0.34, 0.02, zFront + 0.01],
          [w * 0.34, 0.02, zFront + 0.01],
          [w * 0.12, h * 0.48, zFront * 0.94],
          [-w * 0.12, h * 0.48, zFront * 0.94],
        ],
        rot,
        pos
      ),
      color: accent,
      depthBias: 0.03,
    };

    const eyeL: RawFace3D = {
      verts: transformVerts(
        [
          [-eyeX - ew, eyeY - eh, zFront + 0.015],
          [-eyeX + ew, eyeY - eh, zFront + 0.015],
          [-eyeX + ew, eyeY + eh, zFront * 0.96],
          [-eyeX - ew, eyeY + eh, zFront * 0.96],
        ],
        rot,
        pos
      ),
      color: eyeColor,
      depthBias: 0.05,
    };

    const eyeR: RawFace3D = {
      verts: transformVerts(
        [
          [eyeX - ew, eyeY - eh, zFront + 0.015],
          [eyeX + ew, eyeY - eh, zFront + 0.015],
          [eyeX + ew, eyeY + eh, zFront * 0.96],
          [eyeX - ew, eyeY + eh, zFront * 0.96],
        ],
        rot,
        pos
      ),
      color: eyeColor,
      depthBias: 0.05,
    };

    return {
      faces: [...headBox, maskQuad, eyeL, eyeR],
      anchor: [pos[0] + w * 0.22, pos[1] + h * 0.65, pos[2]],
    };
  }

  const frontTone = part.role === "chest" ? accent : main;
  return {
    faces: makeFrustumFaces(pos, rot, [w, h, d], main, frontTone, tx, tz),
    anchor: [pos[0] + w * 0.2, pos[1] + h * 0.55, pos[2]],
  };
}

export function buildIsometricDiagram(
  model: PapercraftModel,
  targetWidth: number,
  targetHeight: number,
  activePartIndex?: number
): IsometricDiagram {
  const isCover = activePartIndex === undefined;
  const visibleParts = isCover
    ? model.parts
    : model.parts.slice(0, activePartIndex + 1);

  const projectedFaces: ProjectedFace[] = [];
  const rawAnchors: { letter: string; color: string; pos3D: Vec3 }[] = [];
  let arrow3D: { from: Vec3; to: Vec3 } | undefined;

  visibleParts.forEach((part, idx) => {
    const isCurrentStep = !isCover && idx === activePartIndex;
    const isGhost = !isCover && idx < activePartIndex;

    let stepOffset: Vec3 = [0, 0, 0];
    if (isCurrentStep && idx > 0) {
      if (part.role === "snout" || part.role === "chest")
        stepOffset = [0, 0.05, 0.34];
      else if (part.role === "tail" || part.role === "tail-tip")
        stepOffset = [0, 0.14, -0.34];
      else if (part.role === "legs" || part.role.startsWith("leg-"))
        stepOffset = [0, -0.26, 0];
      else stepOffset = [0, 0.32, 0];

      const { anchor: dockedAnchor } = getPart3DFacesAndAnchor(part, [0, 0, 0]);
      const { anchor: liftedAnchor } = getPart3DFacesAndAnchor(part, stepOffset);
      arrow3D = { from: liftedAnchor, to: dockedAnchor };
    }

    const { faces, anchor } = getPart3DFacesAndAnchor(part, stepOffset);

    if (isCover) {
      rawAnchors.push({
        letter: part.letterLabel,
        color: part.color,
        pos3D: anchor,
      });
    }

    for (const f of faces) {
      const proj = f.verts.map(projectPoint);
      const avgDepth =
        proj.reduce((s, item) => s + item.depth, 0) / proj.length +
        (f.depthBias ?? 0);

      projectedFaces.push({
        points: proj.map((item) => item.pt),
        fill: isGhost ? "#F3EFE7" : f.color,
        stroke: isGhost ? "#C2BBB0" : "#1E1D1B",
        strokeWidth: isGhost ? 0.2 : 0.3,
        isGhost,
        depth: avgDepth,
      });
    }
  });

  projectedFaces.sort((a, b) => a.depth - b.depth);

  const allPts: Vec2[] = projectedFaces.flatMap((f) => f.points);
  if (allPts.length === 0) {
    return { width: targetWidth, height: targetHeight, faces: [], badges: [] };
  }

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

  const pad = isCover ? targetWidth * 0.16 : targetWidth * 0.12;
  const spanX = Math.max(0.01, maxX - minX);
  const spanY = Math.max(0.01, maxY - minY);
  const scale = Math.min(
    (targetWidth - pad * 2) / spanX,
    (targetHeight - pad * 2) / spanY
  );

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const map2D = ([x, y]: Vec2): Vec2 => [
    targetWidth / 2 + (x - cx) * scale,
    targetHeight / 2 + (y - cy) * scale,
  ];

  const mappedFaces = projectedFaces.map((f) => ({
    ...f,
    points: f.points.map(map2D),
  }));

  const badges: ProjectedBadge[] = rawAnchors.map((a, idx) => {
    const target = map2D(projectPoint(a.pos3D).pt);
    const dx = target[0] - targetWidth / 2;
    const dy = target[1] - targetHeight / 2;
    const len = Math.max(1, Math.hypot(dx, dy));
    const push = 9 + (idx % 3) * 3.5;
    const badgePos: Vec2 = [
      Math.max(8, Math.min(targetWidth - 8, target[0] + (dx / len) * push)),
      Math.max(8, Math.min(targetHeight - 8, target[1] + (dy / len) * push)),
    ];
    return {
      letter: a.letter,
      color: a.color,
      target,
      badgePos,
    };
  });

  const arrow: ProjectedArrow | undefined = arrow3D
    ? {
        from: map2D(projectPoint(arrow3D.from).pt),
        to: map2D(projectPoint(arrow3D.to).pt),
      }
    : undefined;

  return {
    width: targetWidth,
    height: targetHeight,
    faces: mappedFaces,
    badges,
    arrow,
  };
}
