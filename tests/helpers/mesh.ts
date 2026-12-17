import { computeVertexNormals, type TriangleMesh } from "@/server/engine3d/mesh/mesh";

/**
 * Shared mesh fixtures for Phase 4/5 tests.
 */

export function buildCubeMesh(
  size = 2,
  translate: [number, number, number] = [0, 0, 0]
): TriangleMesh {
  const s = size / 2;
  const [tx, ty, tz] = translate;
  const v: Array<[number, number, number]> = [
    [-s + tx, -s + ty, -s + tz], // 0
    [s + tx, -s + ty, -s + tz], // 1
    [s + tx, s + ty, -s + tz], // 2
    [-s + tx, s + ty, -s + tz], // 3
    [-s + tx, -s + ty, s + tz], // 4
    [s + tx, -s + ty, s + tz], // 5
    [s + tx, s + ty, s + tz], // 6
    [-s + tx, s + ty, s + tz], // 7
  ];
  const positions: number[] = [];
  for (const [x, y, z] of v) positions.push(x, y, z);
  // CCW seen from outside
  const indices: number[] = [
    0, 2, 1, 0, 3, 2, // back (-z)
    4, 5, 6, 4, 6, 7, // front (+z)
    0, 1, 5, 0, 5, 4, // bottom (-y)
    3, 7, 6, 3, 6, 2, // top (+y)
    0, 4, 7, 0, 7, 3, // left (-x)
    1, 2, 6, 1, 6, 5, // right (+x)
  ];
  const mesh: TriangleMesh = { positions, normals: [], indices };
  mesh.normals = computeVertexNormals(mesh);
  return mesh;
}

export function mergeMeshes(...meshes: TriangleMesh[]): TriangleMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const mesh of meshes) {
    const offset = positions.length / 3;
    positions.push(...mesh.positions);
    for (const i of mesh.indices) indices.push(i + offset);
  }
  return { positions, normals: [], indices };
}
