import "server-only";
import sharp, { type OutputInfo } from "sharp";
import { computeVertexNormals, type TriangleMesh } from "@/server/engine3d/mesh/mesh";
import { exportGlb } from "@/server/engine3d/mesh/glb-io";
import { ProviderPermanentError } from "@/server/ai/ai-gateway";

/**
 * Free, local image-to-3D provider ("local-relief"): extrudes the photo's
 * foreground silhouette into a closed, inflated "plush" solid. No external API,
 * no cost. The task id is self-contained (downscaled mask + colour), so polling
 * and retries are stateless and deterministic.
 * shortcut: silhouette inflation, not true depth; upgrade to an ML provider
 * (Meshy/Tripo adapters) by enabling one in AiProviderConfig.
 */

export const LOCAL_RELIEF_PREFIX = "local-relief:";
const GRID = { SIMPLE: 24, STANDARD: 40, DETAILED: 56 } as const;

interface ReliefTask {
  w: number;
  h: number;
  m: string; // base64, one byte per cell: 1 = foreground
  c: [number, number, number]; // average sRGB colour 0..255
}

export async function buildLocalReliefTaskId(
  imageBytes: Uint8Array,
  quality: keyof typeof GRID
): Promise<string> {
  let raw: { data: Buffer; info: OutputInfo };
  try {
    const n = GRID[quality];
    raw = await sharp(Buffer.from(imageBytes))
      .rotate()
      .resize(n, n, { fit: "inside" })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
  } catch (err) {
    throw new ProviderPermanentError({
      message: `Local relief could not decode image: ${err instanceof Error ? err.message : "unknown"}`,
      errorCode: "IMAGE_TO_3D_LOCAL_DECODE_FAILED",
    });
  }
  const { width: w, height: h } = raw.info;
  const px = raw.data;
  const at = (x: number, y: number) => (y * w + x) * 4;

  const hasAlpha = px.some((_, i) => i % 4 === 3 && px[i] < 250);
  const mask = new Uint8Array(w * h);
  if (hasAlpha) {
    for (let i = 0; i < w * h; i++) mask[i] = px[i * 4 + 3] > 128 ? 1 : 0;
  } else {
    // Background = per-channel median of the border pixels.
    const border: number[][] = [[], [], []];
    for (let x = 0; x < w; x++) for (const y of [0, h - 1]) for (let k = 0; k < 3; k++) border[k].push(px[at(x, y) + k]);
    for (let y = 0; y < h; y++) for (const x of [0, w - 1]) for (let k = 0; k < 3; k++) border[k].push(px[at(x, y) + k]);
    const bg = border.map((a) => a.sort((p, q) => p - q)[a.length >> 1]);
    for (let i = 0; i < w * h; i++) {
      const d = Math.hypot(px[i * 4] - bg[0], px[i * 4 + 1] - bg[1], px[i * 4 + 2] - bg[2]);
      mask[i] = d > 40 ? 1 : 0;
    }
  }

  let fg = mask.reduce((s, v) => s + v, 0);
  if (fg < w * h * 0.02 || fg > w * h * 0.98) {
    mask.fill(1); // no usable silhouette: fall back to a full slab
    fg = w * h;
  }

  const c = [0, 0, 0];
  for (let i = 0; i < w * h; i++) if (mask[i]) for (let k = 0; k < 3; k++) c[k] += px[i * 4 + k];
  const task: ReliefTask = {
    w,
    h,
    m: Buffer.from(mask).toString("base64"),
    c: c.map((v) => Math.round(v / fg)) as [number, number, number],
  };
  return LOCAL_RELIEF_PREFIX + Buffer.from(JSON.stringify(task)).toString("base64url");
}

function srgbToLinear(v: number): number {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function buildLocalReliefMesh(taskId: string): { mesh: TriangleMesh; color: [number, number, number] } {
  if (!taskId.startsWith(LOCAL_RELIEF_PREFIX)) {
    throw new ProviderPermanentError({
      message: "Invalid local relief task id.",
      errorCode: "IMAGE_TO_3D_LOCAL_BAD_TASK",
    });
  }
  const t = JSON.parse(
    Buffer.from(taskId.slice(LOCAL_RELIEF_PREFIX.length), "base64url").toString("utf8")
  ) as ReliefTask;
  const { w, h } = t;
  const mask = Buffer.from(t.m, "base64");
  const on = (i: number, j: number) => i >= 0 && j >= 0 && i < w && j < h && mask[j * w + i] === 1;

  // Chamfer distance to the nearest background cell (outside the grid counts as background).
  const dist = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) dist[j * w + i] = on(i, j) ? 1e6 : 0;
  const get = (i: number, j: number) => (i < 0 || j < 0 || i >= w || j >= h ? 0 : dist[j * w + i]);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++)
      if (on(i, j)) dist[j * w + i] = Math.min(dist[j * w + i], get(i - 1, j) + 1, get(i, j - 1) + 1);
  for (let j = h - 1; j >= 0; j--)
    for (let i = w - 1; i >= 0; i--)
      if (on(i, j)) dist[j * w + i] = Math.min(dist[j * w + i], get(i + 1, j) + 1, get(i, j + 1) + 1);
  let dmax = 1;
  for (let k = 0; k < w * h; k++) if (mask[k] && dist[k] > dmax) dmax = dist[k];

  const scale = Math.max(w, h);
  const cellHalfDepth = (i: number, j: number) =>
    (0.04 + 0.12 * Math.sqrt(dist[j * w + i] / dmax)) * (Math.min(w, h) / scale + 0.5);

  const positions: number[] = [];
  const indices: number[] = [];
  const front = new Map<number, number>();
  const back = new Map<number, number>();
  const cornerHalfDepth = (ci: number, cj: number) => {
    let sum = 0;
    let n = 0;
    for (const [di, dj] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) {
      if (on(ci + di, cj + dj)) {
        sum += cellHalfDepth(ci + di, cj + dj);
        n++;
      }
    }
    return sum / n;
  };
  const vid = (store: Map<number, number>, ci: number, cj: number, sign: 1 | -1) => {
    const key = cj * (w + 1) + ci;
    let id = store.get(key);
    if (id === undefined) {
      id = positions.length / 3;
      positions.push((ci - w / 2) / scale, (h / 2 - cj) / scale, sign * cornerHalfDepth(ci, cj));
      store.set(key, id);
    }
    return id;
  };
  const F = (ci: number, cj: number) => vid(front, ci, cj, 1);
  const B = (ci: number, cj: number) => vid(back, ci, cj, -1);

  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (!on(i, j)) continue;
      // a=TL b=TR c=BR d=BL (world y is up). Front CCW from +z.
      const [a, b, c, d]: Array<[number, number]> = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
      indices.push(F(...d), F(...c), F(...b), F(...d), F(...b), F(...a));
      indices.push(B(...d), B(...b), B(...c), B(...d), B(...a), B(...b));
      // Boundary walls in CCW edge order p->q: (fp,bp,bq),(fp,bq,fq).
      const wall = (p: [number, number], q: [number, number]) =>
        indices.push(F(...p), B(...p), B(...q), F(...p), B(...q), F(...q));
      if (!on(i, j + 1)) wall(d, c);
      if (!on(i + 1, j)) wall(c, b);
      if (!on(i, j - 1)) wall(b, a);
      if (!on(i - 1, j)) wall(a, d);
    }
  }

  const mesh: TriangleMesh = { positions, normals: [], indices };
  mesh.normals = computeVertexNormals(mesh);
  return { mesh, color: t.c };
}

export function buildLocalReliefGlb(taskId: string): { glb: Uint8Array; faceCount: number } {
  const { mesh, color } = buildLocalReliefMesh(taskId);
  const glb = exportGlb([
    {
      name: "relief",
      mesh,
      colorLinearRgb: [srgbToLinear(color[0]), srgbToLinear(color[1]), srgbToLinear(color[2])],
    },
  ]);
  return { glb, faceCount: mesh.indices.length / 3 };
}
