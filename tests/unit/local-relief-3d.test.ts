import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { getImageTo3DAdapter } from "@/server/ai/image-to-3d-service";
import { buildLocalReliefMesh } from "@/server/ai/local-relief-3d";
import { parseGlb } from "@/server/engine3d/mesh/glb-io";
import { resolveProviderApiKeyFromEnv } from "@/server/ai/provider-registry";

async function discPng(): Promise<Uint8Array> {
  const svg = `<svg width="128" height="128" xmlns="http://www.w3.org/2000/svg"><rect width="128" height="128" fill="white"/><circle cx="64" cy="64" r="40" fill="orange"/></svg>`;
  return new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer());
}

function signedVolume(p: number[], idx: number[]): number {
  let v = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
    v +=
      (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) -
        p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) +
        p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) /
      6;
  }
  return v;
}

describe("local-relief free image-to-3D provider", () => {
  it("needs no API key and builds a closed, outward-facing GLB that the pipeline can parse", async () => {
    expect(resolveProviderApiKeyFromEnv("local-relief")).toBeTruthy();
    const adapter = getImageTo3DAdapter("local-relief");
    const taskId = await adapter.submit({
      imageBytes: await discPng(),
      mimeType: "image/png",
      qualityLevel: "STANDARD",
      apiKey: "local",
    });
    const task = await adapter.poll({ taskId, apiKey: "local" });
    expect(task.status).toBe("SUCCEEDED");
    expect(task.faceCount).toBeGreaterThan(100);

    const bytes = new Uint8Array(await (await fetch(task.glbUrl!)).arrayBuffer());
    expect(parseGlb(bytes).mesh.indices.length).toBeGreaterThan(300);

    const { mesh } = buildLocalReliefMesh(taskId);
    expect(signedVolume(mesh.positions, mesh.indices)).toBeGreaterThan(0.01);
  });
});
