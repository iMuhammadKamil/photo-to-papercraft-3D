import "server-only";
import { Client } from "@gradio/client";
import { buildLocalReliefGlb, buildLocalReliefTaskId } from "@/server/ai/local-relief-3d";
import {
  ProviderPermanentError,
  ProviderTransientError,
  classifyHttpFailure,
} from "@/server/ai/ai-gateway";

/**
 * Phase 5 Image-to-3D provider clients (Master Plan §13.1).
 * Two real provider integrations, selected via the `AiProviderConfig.providerKey`:
 * - `meshy-v2`  → Meshy AI Image-to-3D API v2 (primary): docs.meshy.ai/en/api/v2/image-to-3d
 * - `tripo-v3`  → Tripo AI Image-to-Model API v3 (backup): developers.tripo3d.ai/en/docs
 *
 * Both return a `Provider3DTask` handle whose `taskId` is checkpointed on the
 * GenerationJob so retries resume polling instead of re-paying for a new task.
 */

export type Provider3DStatus = "PENDING" | "IN_PROGRESS" | "SUCCEEDED" | "FAILED";

export interface Provider3DTask {
  taskId: string;
  status: Provider3DStatus;
  progressPercent: number;
  glbUrl?: string;
  objUrl?: string;
  stlUrl?: string;
  faceCount?: number;
  creditsConsumed?: number;
  errorMessage?: string;
}

export interface SubmitImageTo3DParams {
  /** Raw image bytes (≤10 MB validated upstream). */
  imageBytes: Uint8Array;
  mimeType: string;
  qualityLevel: "SIMPLE" | "STANDARD" | "DETAILED";
  apiKey: string;
  fetchImpl?: typeof fetch;
  abortSignal?: AbortSignal;
}

export interface PollImageTo3DParams {
  taskId: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
  abortSignal?: AbortSignal;
}

export const IMAGE_TO_3D_CONSTANTS = {
  QUALITY_TARGET_POLYCOUNT: { SIMPLE: 2000, STANDARD: 6000, DETAILED: 15000 } as const,
  HF_SPACE_VERT_NUM: { SIMPLE: 300, STANDARD: 500, DETAILED: 1000 } as const,
  HF_SPACE_DEFAULT_ID: "LATO-3D/LATO.2",
  HF_SPACE_TIMEOUT_MS: 120_000,
  TRIPO_FACE_LIMIT: { SIMPLE: 20000, STANDARD: 60000, DETAILED: 150000 } as const,
  MESHY_BASE_URL: "https://api.meshy.ai/openapi/v2",
  MESHY_MODEL: "latest",
  MESHY_TEXTURE_MODEL: "meshy-n1",
  MESHY_TARGET_FORMATS: ["glb", "obj", "stl"] as const,
  TRIPO_BASE_URL: "https://openapi.tripo3d.ai/v3",
  TRIPO_MODEL: "v3.1-20260211",
  MAX_POLL_ATTEMPTS: 80,
  POLL_INTERVAL_MS: 5_000,
  MAX_TASK_WAIT_MS: 8 * 60 * 1000,
} as const;

async function raiseForProviderHttp(
  provider: "meshy" | "tripo",
  response: Response,
  bodyPreview: string
): Promise<never> {
  const classification = classifyHttpFailure(response.status);
  const message = `${provider} request failed with HTTP ${response.status}. ${bodyPreview.slice(0, 300)}`;
  if (classification === "transient") {
    throw new ProviderTransientError(message, response.status);
  }
  throw new ProviderPermanentError({
    message,
    httpStatus: response.status,
    errorCode: `IMAGE_TO_3D_PROVIDER_HTTP_${response.status}`,
  });
}

// ---------------------------------------------------------------------------
// Meshy AI — Image-to-3D API v2
// ---------------------------------------------------------------------------

interface MeshyTaskResponse {
  id?: string;
  status?: string;
  progress?: number;
  consumed_credits?: number;
  task_error?: string | null;
  output?: {
    model_urls?: { glb?: string; obj?: string; stl?: string };
    face_count?: number;
  } | null;
}

export function toMeshyDataUri(mimeType: string, imageBase64: string): string {
  return `data:${mimeType};base64,${imageBase64}`;
}

export async function submitMeshyTask(params: SubmitImageTo3DParams): Promise<string> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const response = await fetchImpl(
    `${IMAGE_TO_3D_CONSTANTS.MESHY_BASE_URL}/image-to-3d`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        "Content-Type": "application/json",
      },
      signal: params.abortSignal,
      body: JSON.stringify({
        image_url: toMeshyDataUri(
          params.mimeType,
          Buffer.from(params.imageBytes).toString("base64")
        ),
        ai_model: IMAGE_TO_3D_CONSTANTS.MESHY_MODEL,
        should_texture: true,
        texture_model: IMAGE_TO_3D_CONSTANTS.MESHY_TEXTURE_MODEL,
        target_formats: [...IMAGE_TO_3D_CONSTANTS.MESHY_TARGET_FORMATS],
        topology: "triangle",
        target_polycount:
          IMAGE_TO_3D_CONSTANTS.QUALITY_TARGET_POLYCOUNT[params.qualityLevel],
        origin_at: "bottom",
      }),
    }
  );

  if (!response.ok) {
    const preview = await response.text().catch(() => "");
    await raiseForProviderHttp("meshy", response, preview);
  }

  const payload = (await response.json()) as MeshyTaskResponse;
  if (!payload.id) {
    throw new ProviderTransientError("Meshy task creation returned no task id.");
  }
  return payload.id;
}

export async function pollMeshyTask(params: PollImageTo3DParams): Promise<Provider3DTask> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const response = await fetchImpl(
    `${IMAGE_TO_3D_CONSTANTS.MESHY_BASE_URL}/tasks/${encodeURIComponent(params.taskId)}`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${params.apiKey}` },
      signal: params.abortSignal,
    }
  );

  if (!response.ok) {
    const preview = await response.text().catch(() => "");
    await raiseForProviderHttp("meshy", response, preview);
  }

  const payload = (await response.json()) as MeshyTaskResponse;
  const rawStatus = payload.status ?? "PENDING";
  const status: Provider3DStatus =
    rawStatus === "SUCCEEDED"
      ? "SUCCEEDED"
      : rawStatus === "FAILED" || rawStatus === "CANCELED" || rawStatus === "EXPIRED"
        ? "FAILED"
        : rawStatus === "IN_PROGRESS"
          ? "IN_PROGRESS"
          : "PENDING";

  return {
    taskId: payload.id ?? params.taskId,
    status,
    progressPercent: Math.max(0, Math.min(100, payload.progress ?? 0)),
    glbUrl: payload.output?.model_urls?.glb,
    objUrl: payload.output?.model_urls?.obj,
    stlUrl: payload.output?.model_urls?.stl,
    faceCount: payload.output?.face_count,
    creditsConsumed: payload.consumed_credits,
    errorMessage: payload.task_error ?? undefined,
  };
}

// ---------------------------------------------------------------------------
// Tripo AI — Image-to-Model API v3
// ---------------------------------------------------------------------------

interface TripoEnvelope<T> {
  code?: number;
  message?: string;
  data?: T;
}

interface TripoTaskData {
  task_id?: string;
  status?: string;
  progress?: number;
  output?: { model_url?: string; rendered_image_url?: string } | null;
  credits_consumed?: number;
  error_message?: string;
}

export async function uploadImageToTripo(
  params: SubmitImageTo3DParams & { fileFieldName?: string }
): Promise<string> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const form = new FormData();
  form.append(
    params.fileFieldName ?? "file",
    new Blob([Buffer.from(params.imageBytes)], { type: params.mimeType }),
    `upload.${params.mimeType.split("/")[1] ?? "bin"}`
  );

  const response = await fetchImpl(
    `${IMAGE_TO_3D_CONSTANTS.TRIPO_BASE_URL}/files`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${params.apiKey}` },
      signal: params.abortSignal,
      body: form,
    }
  );

  if (!response.ok) {
    const preview = await response.text().catch(() => "");
    await raiseForProviderHttp("tripo", response, preview);
  }

  const payload = (await response.json()) as TripoEnvelope<{ file_token?: string }>;
  const token = payload.data?.file_token;
  if (!token) {
    throw new ProviderTransientError("Tripo file upload returned no file_token.");
  }
  return token;
}

export async function submitTripoTask(params: SubmitImageTo3DParams): Promise<string> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const fileToken = await uploadImageToTripo(params);

  const response = await fetchImpl(
    `${IMAGE_TO_3D_CONSTANTS.TRIPO_BASE_URL}/generation/image-to-model`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        "Content-Type": "application/json",
      },
      signal: params.abortSignal,
      body: JSON.stringify({
        input: fileToken,
        model: IMAGE_TO_3D_CONSTANTS.TRIPO_MODEL,
        texture: true,
        pbr: false,
        geometry_quality:
          params.qualityLevel === "DETAILED" ? "detailed" : "standard",
        face_limit: IMAGE_TO_3D_CONSTANTS.TRIPO_FACE_LIMIT[params.qualityLevel],
        auto_size: true,
      }),
    }
  );

  if (!response.ok) {
    const preview = await response.text().catch(() => "");
    await raiseForProviderHttp("tripo", response, preview);
  }

  const payload = (await response.json()) as TripoEnvelope<TripoTaskData>;
  if (payload.code !== 0 || !payload.data?.task_id) {
    throw new ProviderTransientError(
      `Tripo task creation failed: ${payload.message ?? "no task id returned"}.`
    );
  }
  return payload.data.task_id;
}

export async function pollTripoTask(params: PollImageTo3DParams): Promise<Provider3DTask> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const response = await fetchImpl(
    `${IMAGE_TO_3D_CONSTANTS.TRIPO_BASE_URL}/tasks/${encodeURIComponent(params.taskId)}`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${params.apiKey}` },
      signal: params.abortSignal,
    }
  );

  if (!response.ok) {
    const preview = await response.text().catch(() => "");
    await raiseForProviderHttp("tripo", response, preview);
  }

  const payload = (await response.json()) as TripoEnvelope<TripoTaskData>;
  const data = payload.data ?? {};
  const rawStatus = data.status ?? "queued";
  const status: Provider3DStatus =
    rawStatus === "success"
      ? "SUCCEEDED"
      : rawStatus === "failed" || rawStatus === "cancelled" || rawStatus === "banned" || rawStatus === "expired"
        ? "FAILED"
        : rawStatus === "running"
          ? "IN_PROGRESS"
          : "PENDING";

  return {
    taskId: data.task_id ?? params.taskId,
    status,
    progressPercent: Math.max(0, Math.min(100, data.progress ?? 0)),
    glbUrl: data.output?.model_url,
    faceCount: undefined,
    creditsConsumed: data.credits_consumed,
    errorMessage: data.error_message ?? undefined,
  };
}

// ---------------------------------------------------------------------------
// Provider dispatch
// ---------------------------------------------------------------------------

export interface ImageTo3DProviderAdapter {
  submit(params: SubmitImageTo3DParams): Promise<string>;
  poll(params: PollImageTo3DParams): Promise<Provider3DTask>;
}

async function submitLocalRelief(params: SubmitImageTo3DParams): Promise<string> {
  return buildLocalReliefTaskId(
    params.imageBytes,
    params.qualityLevel.toUpperCase() as "SIMPLE" | "STANDARD" | "DETAILED"
  );
}

async function pollLocalRelief(params: PollImageTo3DParams): Promise<Provider3DTask> {
  const { glb, faceCount } = buildLocalReliefGlb(params.taskId);
  return {
    taskId: params.taskId,
    status: "SUCCEEDED",
    progressPercent: 100,
    glbUrl: `data:model/gltf-binary;base64,${Buffer.from(glb).toString("base64")}`,
    faceCount,
    creditsConsumed: 0,
  };
}

// ---------------------------------------------------------------------------
// Hugging Face Space (LATO.2) via @gradio/client
// ---------------------------------------------------------------------------

const hfSpaceResults = new Map<string, Provider3DTask>();

export interface HfSpacePredictClient {
  predict(
    endpoint: string,
    params: Record<string, unknown>
  ): Promise<{ data?: unknown }>;
}

export function classifyHfSpaceError(err: unknown): ProviderTransientError {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  const lower = msg.toLowerCase();

  if (
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("abort")
  ) {
    return new ProviderTransientError(
      "3D model generation timed out on the model server. Try a simpler photo or Easy detail.",
      504
    );
  }
  if (
    lower.includes("quota") ||
    lower.includes("zerogpu") ||
    lower.includes("429") ||
    lower.includes("rate limit") ||
    lower.includes("exceeded")
  ) {
    return new ProviderTransientError(
      "Free 3D model server quota is temporarily used up. Please try again later.",
      429
    );
  }
  if (
    lower.includes("paused") ||
    lower.includes("sleeping") ||
    lower.includes("building") ||
    lower.includes("runtime error") ||
    lower.includes("503") ||
    lower.includes("502") ||
    lower.includes("unavailable") ||
    lower.includes("fetch failed")
  ) {
    return new ProviderTransientError(
      "The 3D model server is currently down or restarting. Please try again shortly.",
      503
    );
  }

  return new ProviderTransientError(
    `Hugging Face Space 3D generation failed: ${msg.slice(0, 220)}`,
    503
  );
}

export async function runHfSpaceImageTo3D(
  params: SubmitImageTo3DParams & {
    spaceId?: string;
    seed?: number;
    mode?: string;
    connectClient?: (
      spaceId: string,
      options?: { token?: `hf_${string}` }
    ) => Promise<HfSpacePredictClient>;
  }
): Promise<Provider3DTask> {
  const spaceId =
    params.spaceId ??
    process.env.HF_SPACE_ID?.trim() ??
    IMAGE_TO_3D_CONSTANTS.HF_SPACE_DEFAULT_ID;
  const vertNum = IMAGE_TO_3D_CONSTANTS.HF_SPACE_VERT_NUM[params.qualityLevel];
  const seed = params.seed ?? 42;
  const mode = params.mode ?? "Image to 3D";
  const hfToken =
    params.apiKey && params.apiKey.startsWith("hf_")
      ? (params.apiKey as `hf_${string}`)
      : process.env.HF_TOKEN?.trim().startsWith("hf_")
        ? (process.env.HF_TOKEN.trim() as `hf_${string}`)
        : undefined;

  const connect =
    params.connectClient ??
    ((id: string, opts?: { token?: `hf_${string}` }) =>
      Client.connect(id, opts) as Promise<HfSpacePredictClient>);

  const timeoutPromise = new Promise<never>((_, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("Request timed out waiting for Hugging Face Space."));
    }, IMAGE_TO_3D_CONSTANTS.HF_SPACE_TIMEOUT_MS);
    params.abortSignal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new Error("Request aborted."));
    });
  });

  try {
    const client = await Promise.race([
      connect(spaceId, hfToken ? { token: hfToken } : undefined),
      timeoutPromise,
    ]);

    const imageBlob = new Blob([Buffer.from(params.imageBytes)], {
      type: params.mimeType,
    });

    const prediction = await Promise.race([
      client.predict("/generate", {
        mode,
        image_file: imageBlob,
        vert_num: vertNum,
        seed,
      }),
      timeoutPromise,
    ]);

    const dataArr = Array.isArray(prediction?.data) ? prediction.data : [];
    let glbUrl: string | undefined;
    for (const item of dataArr) {
      if (typeof item === "string" && (item.startsWith("http") || item.startsWith("data:"))) {
        glbUrl = item;
        break;
      }
      if (item && typeof item === "object") {
        const obj = item as { url?: string; path?: string };
        if (typeof obj.url === "string" && obj.url.startsWith("http")) {
          glbUrl = obj.url;
          break;
        }
      }
    }

    if (!glbUrl) {
      throw new Error("Hugging Face Space did not return a 3D model URL.");
    }

    const taskId = `hfspace:${spaceId}:${seed}:${Date.now()}`;
    const task: Provider3DTask = {
      taskId,
      status: "SUCCEEDED",
      progressPercent: 100,
      glbUrl,
      creditsConsumed: 0,
    };
    hfSpaceResults.set(taskId, task);
    return task;
  } catch (err) {
    throw classifyHfSpaceError(err);
  }
}

async function submitHfSpaceTask(params: SubmitImageTo3DParams): Promise<string> {
  const task = await runHfSpaceImageTo3D(params);
  return task.taskId;
}

async function pollHfSpaceTask(params: PollImageTo3DParams): Promise<Provider3DTask> {
  const cached = hfSpaceResults.get(params.taskId);
  if (!cached) {
    throw new ProviderTransientError(
      "Hugging Face Space task result expired before download. Please retry.",
      503
    );
  }
  return cached;
}

export function getImageTo3DAdapter(providerKey: string): ImageTo3DProviderAdapter {
  if (providerKey.startsWith("hfspace") || providerKey.startsWith("lato")) {
    return { submit: submitHfSpaceTask, poll: pollHfSpaceTask };
  }
  if (providerKey.startsWith("local")) {
    return { submit: submitLocalRelief, poll: pollLocalRelief };
  }
  if (providerKey.startsWith("meshy")) {
    return { submit: submitMeshyTask, poll: pollMeshyTask };
  }
  if (providerKey.startsWith("tripo")) {
    return { submit: submitTripoTask, poll: pollTripoTask };
  }
  throw new ProviderPermanentError({
    message: `Unknown image-to-3D provider key: ${providerKey}.`,
    errorCode: "IMAGE_TO_3D_PROVIDER_UNKNOWN",
  });
}

export async function downloadProviderModel(
  url: string,
  fetchImpl: typeof fetch = fetch
): Promise<Uint8Array> {
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new ProviderTransientError(
      `Model download failed with HTTP ${response.status}.`,
      response.status
    );
  }
  return new Uint8Array(await response.arrayBuffer());
}
