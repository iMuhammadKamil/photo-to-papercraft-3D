import "server-only";
import { computeVertexNormals, type TriangleMesh } from "@/server/engine3d/mesh/mesh";
import { ValidationError } from "@/server/http/errors";

/**
 * Binary glTF 2.0 (.glb) I/O (Master Plan §6.1/§6.2).
 * - Parser: reads JSON + BIN chunks, extracts POSITION/INDEX accessors of
 *   every mesh primitive and node names for part segmentation.
 * - Exporter: writes one binary .glb with a node + primitive per part and a
 *   PBR material per part (`baseColorFactor`) so parts keep their colors.
 */

export interface GlbParseResult {
  mesh: TriangleMesh;
  /** Node/mesh name → triangle indices (for semantic part grouping). */
  nodes: Map<string, number[]>;
}

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN"

const COMPONENT_FLOAT = 5126;
const COMPONENT_UNSIGNED_INT = 5125;
const COMPONENT_UNSIGNED_SHORT = 5123;

function align4(n: number): number {
  return (n + 3) & ~3;
}

export function parseGlb(bytes: Uint8Array): GlbParseResult {
  if (bytes.byteLength < 20) {
    throw new ValidationError("GLB file is too small to be valid.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const magic = view.getUint32(0, true);
  if (magic !== GLB_MAGIC) {
    throw new ValidationError("File is not a valid binary glTF (GLB).");
  }
  const jsonLength = view.getUint32(12, true);
  const jsonType = view.getUint32(16, true);
  if (jsonType !== CHUNK_JSON) {
    throw new ValidationError("GLB is missing its JSON chunk.");
  }
  const jsonText = new TextDecoder().decode(
    bytes.subarray(20, 20 + jsonLength)
  );
  let gltf: GlbJson;
  try {
    gltf = JSON.parse(jsonText) as GlbJson;
  } catch {
    throw new ValidationError("GLB JSON chunk is truncated or malformed.");
  }

  let binChunk: Uint8Array | null = null;
  const offset = align4(20 + jsonLength);
  if (offset + 8 <= bytes.byteLength) {
    const chunkType = view.getUint32(offset + 4, true);
    if (chunkType === CHUNK_BIN) {
      const chunkLength = view.getUint32(offset, true);
      binChunk = bytes.subarray(offset + 8, offset + 8 + chunkLength);
    }
  }
  if (!binChunk) {
    throw new ValidationError("GLB is missing its binary chunk.");
  }

  const positions: number[] = [];
  const indices: number[] = [];
  const nodes = new Map<string, number[]>();

  for (const node of gltf.nodes ?? []) {
    const meshIndex = node.mesh;
    if (meshIndex == null) continue;
    const mesh = gltf.meshes?.[meshIndex];
    if (!mesh) continue;
    const nodeName = node.name ?? mesh.name ?? `mesh_${meshIndex}`;
    const triangleList = nodes.get(nodeName) ?? [];

    for (const primitive of mesh.primitives ?? []) {
      const positionAccessor = gltf.accessors?.[primitive.attributes?.POSITION ?? -1];
      const indexAccessor = primitive.indices != null ? gltf.accessors?.[primitive.indices] : undefined;
      if (!positionAccessor || positionAccessor.bufferView == null) {
        throw new ValidationError("GLB primitive lacks a POSITION accessor.");
      }

      const vertexBase = positions.length / 3;
      readVec3Accessor(gltf, binChunk, positionAccessor, (x, y, z) =>
        positions.push(x, y, z)
      );

      if (indexAccessor) {
        const count = indexAccessor.count ?? 0;
        for (let i = 0; i < count; i += 3) {
          const a = readIndex(gltf, binChunk, indexAccessor, i) + vertexBase;
          const b = readIndex(gltf, binChunk, indexAccessor, i + 1) + vertexBase;
          const c = readIndex(gltf, binChunk, indexAccessor, i + 2) + vertexBase;
          triangleList.push(indices.length / 3);
          indices.push(a, b, c);
        }
      } else {
        // Non-indexed primitive: every 3 consecutive vertices form a triangle.
        for (let i = vertexBase; i + 2 < positions.length / 3; i += 3) {
          triangleList.push(indices.length / 3);
          indices.push(i, i + 1, i + 2);
        }
      }
    }
    if (triangleList.length > 0) nodes.set(nodeName, triangleList);
  }

  if (positions.length < 9 || indices.length < 3) {
    throw new ValidationError("GLB contains no usable triangle geometry.");
  }

  const mesh: TriangleMesh = { positions, normals: [], indices };
  mesh.normals = computeVertexNormals(mesh);
  return { mesh, nodes };
}

interface GlbJson {
  asset?: { version?: string };
  scene?: number;
  scenes?: Array<{ nodes?: number[] }>;
  nodes?: Array<{ name?: string; mesh?: number }>;
  meshes?: Array<{
    name?: string;
    primitives?: Array<{
      attributes?: { POSITION?: number };
      indices?: number;
      material?: number;
    }>;
  }>;
  accessors?: Array<{
    bufferView?: number;
    byteOffset?: number;
    componentType?: number;
    count?: number;
    type?: string;
  }>;
  bufferViews?: Array<{
    buffer?: number;
    byteOffset?: number;
    byteLength?: number;
    byteStride?: number;
  }>;
  buffers?: Array<{ byteLength: number }>;
}

function readVec3Accessor(
  gltf: GlbJson,
  bin: Uint8Array,
  accessor: NonNullable<GlbJson["accessors"]>[number],
  push: (x: number, y: number, z: number) => void
): void {
  const bufferView = gltf.bufferViews?.[accessor.bufferView ?? -1];
  if (bufferView == null) throw new ValidationError("GLB accessor has no bufferView.");
  const base = (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const stride = bufferView.byteStride ?? 12;
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const count = accessor.count ?? 0;
  for (let i = 0; i < count; i++) {
    const o = base + i * stride;
    push(dv.getFloat32(o, true), dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true));
  }
}

function readIndex(
  gltf: GlbJson,
  bin: Uint8Array,
  accessor: NonNullable<GlbJson["accessors"]>[number],
  index: number
): number {
  const bufferView = gltf.bufferViews?.[accessor.bufferView ?? -1];
  if (bufferView == null) throw new ValidationError("GLB index accessor has no bufferView.");
  const base = (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  if (accessor.componentType === COMPONENT_UNSIGNED_INT) {
    return dv.getUint32(base + index * 4, true);
  }
  if (accessor.componentType === COMPONENT_UNSIGNED_SHORT) {
    return dv.getUint16(base + index * 2, true);
  }
  throw new ValidationError(
    `Unsupported GLB index componentType ${accessor.componentType}.`
  );
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export interface GlbExportPart {
  name: string;
  mesh: TriangleMesh;
  /** 0..1 linear RGB (not sRGB) for the part's `baseColorFactor`. */
  colorLinearRgb: [number, number, number];
}

interface GlbOutJson {
  asset: { version: string; generator: string };
  scene: number;
  scenes: Array<{ nodes: number[] }>;
  nodes: Array<{ name: string; mesh: number }>;
  meshes: Array<{
    primitives: Array<{
      attributes: { POSITION: number };
      indices: number;
      material: number;
    }>;
  }>;
  materials: Array<{
    name: string;
    pbrMetallicRoughness: { baseColorFactor: [number, number, number, number] };
  }>;
  accessors: Array<{
    bufferView: number;
    componentType: number;
    count: number;
    type: string;
  }>;
  bufferViews: Array<{ buffer: number; byteOffset: number; byteLength: number }>;
  buffers: Array<{ byteLength: number }>;
}

export function exportGlb(parts: GlbExportPart[]): Uint8Array {
  const json: GlbOutJson = {
    asset: { version: "2.0", generator: "Kami 3D Papercraft Studio" },
    scene: 0,
    scenes: [{ nodes: [] }],
    nodes: [],
    meshes: [],
    materials: [],
    accessors: [],
    bufferViews: [],
    buffers: [{ byteLength: 0 }],
  };

  const binChunks: Uint8Array[] = [];
  let binOffset = 0;

  const pushBufferView = (data: Uint8Array): number => {
    const padded = new Uint8Array(align4(data.byteLength));
    padded.set(data);
    json.bufferViews.push({
      buffer: 0,
      byteOffset: binOffset,
      byteLength: data.byteLength,
    });
    binChunks.push(padded);
    binOffset += padded.byteLength;
    return json.bufferViews.length - 1;
  };

  parts.forEach((part, partIndex) => {
    const positionData = new Float32Array(part.mesh.positions);
    const positionView = pushBufferView(
      new Uint8Array(positionData.buffer, positionData.byteOffset, positionData.byteLength)
    );
    json.accessors.push({
      bufferView: positionView,
      componentType: COMPONENT_FLOAT,
      count: part.mesh.positions.length / 3,
      type: "VEC3",
    });
    const positionAccessor = json.accessors.length - 1;

    const indexData = new Uint32Array(part.mesh.indices);
    const indexView = pushBufferView(
      new Uint8Array(indexData.buffer, indexData.byteOffset, indexData.byteLength)
    );
    json.accessors.push({
      bufferView: indexView,
      componentType: COMPONENT_UNSIGNED_INT,
      count: part.mesh.indices.length,
      type: "SCALAR",
    });
    const indexAccessor = json.accessors.length - 1;

    json.materials.push({
      name: `${part.name}_material`,
      pbrMetallicRoughness: {
        baseColorFactor: [...part.colorLinearRgb, 1],
      },
    });
    const materialIndex = json.materials.length - 1;

    json.meshes.push({
      primitives: [
        {
          attributes: { POSITION: positionAccessor },
          indices: indexAccessor,
          material: materialIndex,
        },
      ],
    });
    const meshIndex = json.meshes.length - 1;

    json.nodes.push({ name: part.name, mesh: meshIndex });
    const nodeIndex = json.nodes.length - 1;
    json.scenes[0].nodes.push(nodeIndex);
    void partIndex;
  });

  json.buffers[0].byteLength = binOffset;

  const binTotal = new Uint8Array(align4(binOffset));
  let cursor = 0;
  for (const chunk of binChunks) {
    binTotal.set(chunk, cursor);
    cursor += chunk.byteLength;
  }

  const jsonText = JSON.stringify(json);
  const jsonPadded = new TextEncoder().encode(jsonText);
  const jsonChunkLength = align4(jsonPadded.byteLength);
  const jsonChunk = new Uint8Array(jsonChunkLength);
  jsonChunk.set(jsonPadded);
  for (let i = jsonPadded.byteLength; i < jsonChunkLength; i++) jsonChunk[i] = 0x20; // pad with spaces

  const binChunkLength = binTotal.byteLength;
  const totalLength = 12 + 8 + jsonChunkLength + 8 + binChunkLength;

  const out = new Uint8Array(totalLength);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, GLB_MAGIC, true);
  dv.setUint32(4, 2, true); // glTF version
  dv.setUint32(8, totalLength, true);
  dv.setUint32(12, jsonChunkLength, true);
  dv.setUint32(16, CHUNK_JSON, true);
  out.set(jsonChunk, 20);
  const binHeaderOffset = 20 + jsonChunkLength;
  dv.setUint32(binHeaderOffset, binChunkLength, true);
  dv.setUint32(binHeaderOffset + 4, CHUNK_BIN, true);
  out.set(binTotal, binHeaderOffset + 8);

  return out;
}
