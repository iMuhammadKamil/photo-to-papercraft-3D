import "server-only";
import type { SubjectAnalysis } from "@/server/ai/vision-engine";
import { exportGlb } from "@/server/engine3d/mesh/glb-io";
import {
  computeVertexNormals,
  type TriangleMesh,
} from "@/server/engine3d/mesh/mesh";
import { hexToLinearRgb } from "@/server/engine3d/geometry/segmentation";

/**
 * Free, deterministic Vision-Guided 3D Papercraft Synthesizer.
 * Converts Gemini Vision's structured part decomposition (partCode, role,
 * relativeDimensions, approximatePosition, colorHex) into a clean, closed,
 * outward-facing multi-part low-poly GLB centered at X/Z = 0, grounded at Y = 0,
 * and uniformly scaled to max dimension = 2.0 units.
 *
 * Because each part is a clean 12-triangle tapered frustum, Stage 6 unfolding
 * produces large, buildable, gap-free A4 papercraft nets instead of noisy shards.
 */

function roleTaper(role: string): { tx: number; tz: number } {
  const r = role.toLowerCase();
  if (/ear|wing|fin|leaf/.test(r)) return { tx: 0.58, tz: 0.72 };
  if (/trunk|snout|beak|tail|horn|tusk/.test(r)) return { tx: 0.62, tz: 0.62 };
  if (/leg|foot|paw|pillar|stem/.test(r)) return { tx: 0.82, tz: 0.82 };
  if (/head|crown|roof|dome/.test(r)) return { tx: 0.78, tz: 0.8 };
  return { tx: 0.86, tz: 0.88 };
}

function buildTaperedFrustum(
  w: number,
  h: number,
  d: number,
  cx: number,
  cy: number,
  cz: number,
  tx: number,
  tz: number
): TriangleMesh {
  const hwb = Math.max(0.06, w) / 2;
  const hdb = Math.max(0.06, d) / 2;
  const hwt = hwb * tx;
  const hdt = hdb * tz;
  const hh = Math.max(0.06, h) / 2;

  const verts: Array<[number, number, number]> = [
    // Bottom ring (y = cy - hh)
    [cx - hwb, cy - hh, cz - hdb], // 0: back-left
    [cx + hwb, cy - hh, cz - hdb], // 1: back-right
    [cx + hwb, cy - hh, cz + hdb], // 2: front-right
    [cx - hwb, cy - hh, cz + hdb], // 3: front-left
    // Top ring (y = cy + hh)
    [cx - hwt, cy + hh, cz - hdt], // 4: back-left
    [cx + hwt, cy + hh, cz - hdt], // 5: back-right
    [cx + hwt, cy + hh, cz + hdt], // 6: front-right
    [cx - hwt, cy + hh, cz + hdt], // 7: front-left
  ];

  const positions: number[] = [];
  for (const [x, y, z] of verts) positions.push(x, y, z);

  // Outward-facing CCW winding
  const indices: number[] = [
    0, 1, 2, 0, 2, 3, // bottom (-y)
    4, 6, 5, 4, 7, 6, // top (+y)
    3, 2, 6, 3, 6, 7, // front (+z)
    1, 0, 4, 1, 4, 5, // back (-z)
    0, 3, 7, 0, 7, 4, // left (-x)
    2, 1, 5, 2, 5, 6, // right (+x)
  ];

  const mesh: TriangleMesh = { positions, normals: [], indices };
  mesh.normals = computeVertexNormals(mesh);
  return mesh;
}

export function synthesizeVision3DGlb(
  vision: Pick<SubjectAnalysis, "parts">
): { glb: Uint8Array; faceCount: number } {
  const rawParts = vision.parts.map((part) => {
    const { tx, tz } = roleTaper(part.role);
    const w = Math.max(0.12, Math.min(2.5, part.relativeDimensions.width));
    const h = Math.max(0.12, Math.min(2.5, part.relativeDimensions.height));
    const d = Math.max(0.12, Math.min(2.5, part.relativeDimensions.depth));
    const mesh = buildTaperedFrustum(
      w,
      h,
      d,
      part.approximatePosition.x,
      part.approximatePosition.y,
      part.approximatePosition.z,
      tx,
      tz
    );
    return { part, mesh };
  });

  // Compute global bounds so the assembled model is centered on X/Z, grounded at Y=0, and scaled to maxDim = 2.0
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (const { mesh } of rawParts) {
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const x = mesh.positions[i];
      const y = mesh.positions[i + 1];
      const z = mesh.positions[i + 2];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }

  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const maxDim = Math.max(0.01, maxX - minX, maxY - minY, maxZ - minZ);
  const scale = 2.0 / maxDim;

  let faceCount = 0;
  const glbParts = rawParts.map(({ part, mesh }) => {
    const p = mesh.positions;
    for (let i = 0; i < p.length; i += 3) {
      p[i] = (p[i] - cx) * scale;
      p[i + 1] = (p[i + 1] - minY) * scale;
      p[i + 2] = (p[i + 2] - cz) * scale;
    }
    mesh.normals = computeVertexNormals(mesh);
    faceCount += mesh.indices.length / 3;
    return {
      name: part.partCode,
      mesh,
      colorLinearRgb: hexToLinearRgb(part.colorHex),
    };
  });

  return { glb: exportGlb(glbParts), faceCount };
}
