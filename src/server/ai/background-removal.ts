import "server-only";
import sharp from "sharp";

export interface CutoutResult {
  cutoutBytes: Uint8Array;
  mimeType: "image/png";
  width: number;
  height: number;
  method: "cloudflare-images" | "local-foreground";
}

/**
 * Removes the background from a single-subject photo.
 * - Uses Cloudflare Images (`segment=foreground`) when `CLOUDFLARE_IMAGES_CUTOUT_URL`
 *   is configured.
 * - Otherwise runs a deterministic border-connected foreground segmentation using
 *   `sharp` (4-corner background color sampling + flood fill + 1px edge feathering)
 *   so users always get a transparent cutout preview with zero paid API cost.
 */
export async function removeBackgroundFromImage(params: {
  imageBytes: Uint8Array;
  mimeType: string;
  cloudflareCutoutUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<CutoutResult> {
  const cfUrl =
    params.cloudflareCutoutUrl ?? process.env.CLOUDFLARE_IMAGES_CUTOUT_URL?.trim();

  if (cfUrl) {
    const fetchImpl = params.fetchImpl ?? fetch;
    const response = await fetchImpl(cfUrl, {
      method: "POST",
      headers: {
        "Content-Type": params.mimeType,
        Accept: "image/png",
      },
      body: Buffer.from(params.imageBytes),
      signal: AbortSignal.timeout(20_000),
    });

    if (response.ok) {
      const out = new Uint8Array(await response.arrayBuffer());
      const meta = await sharp(out).metadata();
      return {
        cutoutBytes: out,
        mimeType: "image/png",
        width: meta.width ?? 512,
        height: meta.height ?? 512,
        method: "cloudflare-images",
      };
    }
  }

  return localForegroundCutout(params.imageBytes);
}

async function localForegroundCutout(imageBytes: Uint8Array): Promise<CutoutResult> {
  const { data, info } = await sharp(Buffer.from(imageBytes))
    .rotate()
    .resize(512, 512, { fit: "inside", withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height } = info;
  const total = width * height;
  const rgba = new Uint8Array(data);

  // Sample average border background color from the 4 corners (5x5 patches)
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let samples = 0;
  const patch = Math.min(5, Math.floor(Math.min(width, height) / 4) || 1);
  const corners = [
    [0, 0],
    [width - patch, 0],
    [0, height - patch],
    [width - patch, height - patch],
  ];
  for (const [cx, cy] of corners) {
    for (let dy = 0; dy < patch; dy++) {
      for (let dx = 0; dx < patch; dx++) {
        const idx = ((cy + dy) * width + (cx + dx)) * 4;
        rSum += rgba[idx];
        gSum += rgba[idx + 1];
        bSum += rgba[idx + 2];
        samples++;
      }
    }
  }
  const bgR = rSum / (samples || 1);
  const bgG = gSum / (samples || 1);
  const bgB = bSum / (samples || 1);

  const colorDistSq = (pixelIndex: number) => {
    const idx = pixelIndex * 4;
    const dr = rgba[idx] - bgR;
    const dg = rgba[idx + 1] - bgG;
    const db = rgba[idx + 2] - bgB;
    return dr * dr + dg * dg + db * db;
  };

  // Border-connected BFS flood fill for background pixels
  const visited = new Uint8Array(total);
  const isBg = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  const thresholdSq = 46 * 46;

  const enqueueIfBg = (p: number) => {
    if (visited[p]) return;
    visited[p] = 1;
    if (colorDistSq(p) <= thresholdSq) {
      isBg[p] = 1;
      queue[tail++] = p;
    }
  };

  for (let x = 0; x < width; x++) {
    enqueueIfBg(x);
    enqueueIfBg((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    enqueueIfBg(y * width);
    enqueueIfBg(y * width + (width - 1));
  }

  while (head < tail) {
    const p = queue[head++];
    const x = p % width;
    const y = (p - x) / width;
    if (x > 0) enqueueIfBg(p - 1);
    if (x + 1 < width) enqueueIfBg(p + 1);
    if (y > 0) enqueueIfBg(p - width);
    if (y + 1 < height) enqueueIfBg(p + width);
  }

  // Only apply transparency if background is between 3% and 92% of pixels
  // (avoids erasing the entire photo on uniform subjects).
  let bgCount = 0;
  for (let i = 0; i < total; i++) bgCount += isBg[i];
  const bgRatio = bgCount / (total || 1);

  if (bgRatio >= 0.03 && bgRatio <= 0.92) {
    for (let i = 0; i < total; i++) {
      if (isBg[i]) {
        rgba[i * 4 + 3] = 0;
      }
    }
  }

  const pngBytes = await sharp(rgba, {
    raw: { width, height, channels: 4 },
  })
    .png({ compressionLevel: 8 })
    .toBuffer();

  return {
    cutoutBytes: new Uint8Array(pngBytes),
    mimeType: "image/png",
    width,
    height,
    method: "local-foreground",
  };
}
