import "server-only";

/**
 * Core triangle-mesh types and helpers for the Phase 5 geometry pipeline.
 * Positions are flat [x,y,z, x,y,z, ...]; triangles index into positions.
 */

export interface TriangleMesh {
  positions: number[]; // 3 floats per vertex
  normals: number[]; // 3 floats per vertex (computed if empty)
  indices: number[]; // 3 ints per triangle
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface BoundingBox {
  min: Vec3;
  max: Vec3;
  size: Vec3;
  center: Vec3;
}

export function vec3(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

export function vertexAt(mesh: TriangleMesh, index: number): Vec3 {
  return {
    x: mesh.positions[index * 3],
    y: mesh.positions[index * 3 + 1],
    z: mesh.positions[index * 3 + 2],
  };
}

export function triangleCount(mesh: TriangleMesh): number {
  return Math.floor(mesh.indices.length / 3);
}

export function vertexCount(mesh: TriangleMesh): number {
  return Math.floor(mesh.positions.length / 3);
}

export function triangleNormal(
  mesh: TriangleMesh,
  triangleIndex: number
): Vec3 {
  const base = triangleIndex * 3;
  const a = vertexAt(mesh, mesh.indices[base]);
  const b = vertexAt(mesh, mesh.indices[base + 1]);
  const c = vertexAt(mesh, mesh.indices[base + 2]);
  const u = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const v = { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z };
  const n = {
    x: u.y * v.z - u.z * v.y,
    y: u.z * v.x - u.x * v.z,
    z: u.x * v.y - u.y * v.x,
  };
  const len = Math.hypot(n.x, n.y, n.z);
  if (len < 1e-12) return { x: 0, y: 1, z: 0 };
  return { x: n.x / len, y: n.y / len, z: n.z / len };
}

/**
 * Computes smooth per-vertex normals by area-weighted triangle accumulation.
 */
export function computeVertexNormals(mesh: TriangleMesh): number[] {
  const normals = new Array<number>(mesh.positions.length).fill(0);
  for (let t = 0; t < triangleCount(mesh); t++) {
    const n = triangleNormal(mesh, t);
    const base = t * 3;
    for (let k = 0; k < 3; k++) {
      const vi = mesh.indices[base + k] * 3;
      normals[vi] += n.x;
      normals[vi + 1] += n.y;
      normals[vi + 2] += n.z;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    if (len > 1e-12) {
      normals[i] /= len;
      normals[i + 1] /= len;
      normals[i + 2] /= len;
    } else {
      normals[i] = 0;
      normals[i + 1] = 1;
      normals[i + 2] = 0;
    }
  }
  return normals;
}

export function computeBoundingBox(mesh: TriangleMesh): BoundingBox {
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (let i = 0; i < mesh.positions.length; i += 3) {
    min.x = Math.min(min.x, mesh.positions[i]);
    min.y = Math.min(min.y, mesh.positions[i + 1]);
    min.z = Math.min(min.z, mesh.positions[i + 2]);
    max.x = Math.max(max.x, mesh.positions[i]);
    max.y = Math.max(max.y, mesh.positions[i + 1]);
    max.z = Math.max(max.z, mesh.positions[i + 2]);
  }
  if (!Number.isFinite(min.x)) {
    return {
      min: vec3(0, 0, 0),
      max: vec3(0, 0, 0),
      size: vec3(0, 0, 0),
      center: vec3(0, 0, 0),
    };
  }
  const size = { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z };
  return {
    min,
    max,
    size,
    center: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 },
  };
}

/**
 * Manifold validation (Stage 8 quality gate): every directed edge in a closed
 * manifold triangle mesh must have exactly one opposite half-edge.
 */
export function isManifold(mesh: TriangleMesh): boolean {
  const directed = new Map<string, number>();
  for (let t = 0; t < triangleCount(mesh); t++) {
    const base = t * 3;
    for (let k = 0; k < 3; k++) {
      const a = mesh.indices[base + k];
      const b = mesh.indices[base + (k + 1) % 3];
      const key = `${a}>${b}`;
      directed.set(key, (directed.get(key) ?? 0) + 1);
    }
  }
  for (const [key, count] of directed) {
    if (count !== 1) return false;
    const [a, b] = key.split(">");
    if (directed.get(`${b}>${a}`) !== 1) return false;
  }
  return directed.size > 0;
}

/** Extracts the sub-mesh for an ordered triangle list (preserves winding). */
export function extractSubMesh(
  mesh: TriangleMesh,
  triangleIndices: number[]
): { mesh: TriangleMesh; remap: Map<number, number> } {
  const used = new Set<number>();
  for (const t of triangleIndices) {
    for (let k = 0; k < 3; k++) used.add(mesh.indices[t * 3 + k]);
  }
  const remap = new Map<number, number>();
  const positions: number[] = [];
  let next = 0;
  for (const vi of used) {
    remap.set(vi, next++);
    positions.push(
      mesh.positions[vi * 3],
      mesh.positions[vi * 3 + 1],
      mesh.positions[vi * 3 + 2]
    );
  }
  const indices: number[] = [];
  for (const t of triangleIndices) {
    for (let k = 0; k < 3; k++) indices.push(remap.get(mesh.indices[t * 3 + k])!);
  }
  const subMesh: TriangleMesh = { positions, normals: [], indices };
  subMesh.normals = computeVertexNormals(subMesh);
  return { mesh: subMesh, remap };
}
