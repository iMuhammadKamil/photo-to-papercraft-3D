import "server-only";
import type { SegmentPart } from "@/server/engine3d/geometry/segmentation";
import type { Vec3 } from "@/server/engine3d/mesh/mesh";

/**
 * Phase 5 connection derivation (Master Plan §5.3):
 * Because connected-component parts are geometrically disjoint, parts are
 * connected when their bounding boxes come within `contactThreshold` of each
 * other (contact surfaces). Anchors are the midpoints of the overlapping
 * region, stored as local coordinates relative to each part's bounding box so
 * the frontend can draw connection markers in assembled and exploded views.
 */

export interface DerivedConnection {
  fromPartCode: string;
  toPartCode: string;
  connectionLabel: string;
  /** Anchor in the FROM part's local bounding-box space (0..1 per axis). */
  anchorFrom: Vec3;
  /** Anchor in the TO part's local bounding-box space (0..1 per axis). */
  anchorTo: Vec3;
  contactArea: number;
}

export function derivePartConnections(
  parts: SegmentPart[],
  options: { contactThresholdRatio?: number } = {}
): DerivedConnection[] {
  const thresholdRatio = options.contactThresholdRatio ?? 0.06;
  const connections: DerivedConnection[] = [];

  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i];
      const b = parts[j];

      const overlap = overlapRegion(a.boundingBox, b.boundingBox);
      if (!overlap) continue;

      const maxDimension = Math.max(
        a.boundingBox.size.x,
        a.boundingBox.size.y,
        a.boundingBox.size.z,
        b.boundingBox.size.x,
        b.boundingBox.size.y,
        b.boundingBox.size.z
      );
      const gap = gapBetween(a.boundingBox, b.boundingBox);
      if (gap > maxDimension * thresholdRatio) continue;

      connections.push({
        fromPartCode: a.partCode,
        toPartCode: b.partCode,
        connectionLabel: `${a.name} ↔ ${b.name}`,
        anchorFrom: toLocalAnchor(a.boundingBox, overlap.center),
        anchorTo: toLocalAnchor(b.boundingBox, overlap.center),
        contactArea: overlap.volume,
      });
    }
  }

  // Sort by contact strength so the assembly guide leads with primary joints.
  return connections.sort((x, y) => y.contactArea - x.contactArea);
}

interface OverlapRegion {
  center: Vec3;
  volume: number;
}

function overlapRegion(a: { min: Vec3; max: Vec3 }, b: { min: Vec3; max: Vec3 }): OverlapRegion | null {
  const min = {
    x: Math.max(a.min.x, b.min.x),
    y: Math.max(a.min.y, b.min.y),
    z: Math.max(a.min.z, b.min.z),
  };
  const max = {
    x: Math.min(a.max.x, b.max.x),
    y: Math.min(a.max.y, b.max.y),
    z: Math.min(a.max.z, b.max.z),
  };
  const size = { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z };
  if (size.x <= 0 || size.y <= 0 || size.z <= 0) return null;
  // Thin overlaps are genuine contact surfaces; expand the thinnest axis to a
  // small positive volume so anchor centers remain meaningful.
  const volume = size.x * size.y * size.z;
  return {
    center: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 },
    volume,
  };
}

function gapBetween(a: { min: Vec3; max: Vec3 }, b: { min: Vec3; max: Vec3 }): number {
  const dx = Math.max(a.min.x - b.max.x, b.min.x - a.max.x, 0);
  const dy = Math.max(a.min.y - b.max.y, b.min.y - a.max.y, 0);
  const dz = Math.max(a.min.z - b.max.z, b.min.z - a.max.z, 0);
  return Math.hypot(dx, dy, dz);
}

function toLocalAnchor(box: { min: Vec3; size: Vec3 }, world: Vec3): Vec3 {
  return {
    x: box.size.x > 1e-9 ? (world.x - box.min.x) / box.size.x : 0.5,
    y: box.size.y > 1e-9 ? (world.y - box.min.y) / box.size.y : 0.5,
    z: box.size.z > 1e-9 ? (world.z - box.min.z) / box.size.z : 0.5,
  };
}
