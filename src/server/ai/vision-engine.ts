import "server-only";
import { z } from "zod";
import {
  ProviderPermanentError,
  ProviderTransientError,
} from "@/server/ai/ai-gateway";
import { classifyHttpFailure } from "@/server/ai/ai-gateway";
import {
  buildAttemptSignal,
  GEMINI_ATTEMPT_TIMEOUT_MS,
  GEMINI_MODEL,
  isRetryableGeminiStatus,
  nextGeminiFallbackModel,
} from "@/server/ai/gemini-model";
import {
  extractGeminiResponseText,
  parseGeminiJsonObject,
  type GeminiGenerateResponse,
} from "@/server/ai/gemini-json";

/**
 * Phase 4 Vision Engine (Master Plan §5.1, §13.1):
 * Real Google Gemini image understanding that decomposes an uploaded photo
 * into a papercraft subject analysis: subject identity, category, suitability
 * verdict, palette, and low-poly part decomposition hints.
 *
 * The engine talks to `generativelanguage.googleapis.com` with a structured
 * JSON response schema so output is machine-validated — no canned fallbacks.
 */

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export const SUBJECT_CATEGORIES_VISION = [
  "ANIMAL",
  "HUMAN_FIGURE",
  "PLANT",
  "VEHICLE",
  "BUILDING",
  "FURNITURE",
  "MACHINE",
  "ELECTRONICS",
  "MONUMENT",
  "OTHER",
] as const;

const partSpecSchema = z.object({
  partCode: z.string().min(1).max(8),
  name: z.string().min(1).max(60),
  role: z.string().min(1).max(40),
  colorHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  accentColorHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  relativeDimensions: z.object({
    width: z.number().positive().max(4),
    height: z.number().positive().max(4),
    depth: z.number().positive().max(4),
  }),
  approximatePosition: z.object({
    x: z.number().min(-2).max(2),
    y: z.number().min(-2).max(2),
    z: z.number().min(-2).max(2),
  }),
});

export const subjectAnalysisSchema = z.object({
  subjectName: z.string().min(1).max(120),
  subjectCategory: z.enum(SUBJECT_CATEGORIES_VISION),
  summary: z.string().min(1).max(600),
  difficulty: z.enum(["Beginner", "Intermediate", "Master"]),
  estimatedBuildMinutes: z.number().int().min(5).max(1200),
  isEligibleForPapercraft: z.boolean(),
  ineligibilityReason: z
    .string()
    .max(400)
    .nullish()
    .transform((v) => v ?? undefined),
  palette: z.array(z.string().regex(/^#[0-9A-Fa-f]{6}$/)).min(1).max(8),
  parts: z.array(partSpecSchema).min(1).max(12),
});

export type SubjectAnalysis = z.infer<typeof subjectAnalysisSchema>;

export interface VisionEngineResult {
  analysis: SubjectAnalysis;
  totalTokens: number;
}

const VISION_SYSTEM_PROMPT = `You are the vision engine of Foldify, a system that converts photos into low-poly 3D papercraft models.
Analyze the attached photograph and respond ONLY with JSON matching this schema:
{
  "subjectName": string — concise real-world subject name (e.g. "Pembroke Welsh Corgi"),
  "subjectCategory": one of ANIMAL | HUMAN_FIGURE | PLANT | VEHICLE | BUILDING | FURNITURE | MACHINE | ELECTRONICS | MONUMENT | OTHER,
  "summary": string — one or two friendly sentences describing the subject and how a paper model of it will look,
  "difficulty": one of Beginner | Intermediate | Master (build difficulty for a papercraft model),
  "estimatedBuildMinutes": integer 5..1200,
  "isEligibleForPapercraft": boolean — true only when the photo shows ONE clear physical subject suitable for a 3D papercraft model,
  "ineligibilityReason": string — required when isEligibleForPapercraft is false (screenshots, documents, text, landscapes without a single subject, multiple disconnected subjects, heavily occluded subjects),
  "palette": array of 1-8 hex colors "#RRGGBB" sampled from the subject (dominant first),
  "parts": array of 3-12 objects decomposing the subject into simple convex-ish modules:
    { "partCode": "A".."L" unique letter, "name": short part name, "role": anatomical/functional role (e.g. body, head, snout, ear-left, leg-fl, tail, wheel-front, roof),
      "colorHex": "#RRGGBB", "accentColorHex": "#RRGGBB",
      "relativeDimensions": { "width": 0.22..2.0, "height": 0.22..2.0, "depth": 0.22..2.0 } proportional sizes,
      "approximatePosition": { "x": -1..1, "y": -1..1, "z": -1..1 } relative center position in the assembled model }
}
Rules: prefer 4-8 parts for simple subjects and up to 12 for complex ones; parts must roughly tile the whole subject with body as part A; never invent text, brands, or people's identities.`;

export interface AnalyzeImageParams {
  imageBase64: string;
  mimeType: string;
  apiKey: string;
  qualityLevel: "SIMPLE" | "STANDARD" | "DETAILED";
  fetchImpl?: typeof fetch;
  model?: string;
  timeoutMs?: number;
  abortSignal?: AbortSignal;
}

export async function analyzeImageWithGemini(
  params: AnalyzeImageParams
): Promise<VisionEngineResult> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const model = params.model ?? GEMINI_MODEL;
  const fallbackModel = nextGeminiFallbackModel(model);
  const targetParts =
    params.qualityLevel === "SIMPLE" ? 4 : params.qualityLevel === "DETAILED" ? 10 : 7;

  let response: Response;
  try {
    response = await fetchImpl(
      `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": params.apiKey,
        },
        signal: buildAttemptSignal(
          params.timeoutMs ?? GEMINI_ATTEMPT_TIMEOUT_MS,
          params.abortSignal
        ),
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: `Target module count for this quality level: about ${targetParts} parts.` }],
          },
          contents: [
            {
              parts: [
                { text: VISION_SYSTEM_PROMPT },
                { inline_data: { mime_type: params.mimeType, data: params.imageBase64 } },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.3,
            maxOutputTokens: 8192,
          },
        }),
      }
    );
  } catch (err) {
    if (!params.abortSignal?.aborted && fallbackModel) {
      return analyzeImageWithGemini({ ...params, model: fallbackModel });
    }
    throw new ProviderTransientError(
      `Gemini vision request failed or timed out: ${err instanceof Error ? err.message : "network error"}`
    );
  }

  if (!response.ok) {
    if (isRetryableGeminiStatus(response.status) && fallbackModel) {
      return analyzeImageWithGemini({ ...params, model: fallbackModel });
    }
    const detail = await response.text().catch(() => "");
    const classification = classifyHttpFailure(response.status);
    const message = `Gemini vision request failed with HTTP ${response.status}. ${detail.slice(0, 300)}`;
    if (classification === "transient") {
      throw new ProviderTransientError(message, response.status);
    }
    throw new ProviderPermanentError({
      message,
      httpStatus: response.status,
      errorCode: `VISION_PROVIDER_HTTP_${response.status}`,
    });
  }

  const payload = (await response.json()) as GeminiGenerateResponse;
  if (payload.error) {
    if (fallbackModel) {
      return analyzeImageWithGemini({ ...params, model: fallbackModel });
    }
    throw new ProviderTransientError(
      `Gemini vision returned an error payload: ${payload.error.message ?? "unknown"}`
    );
  }

  const text = extractGeminiResponseText(payload);
  let parsed: unknown;
  try {
    parsed = parseGeminiJsonObject(text);
  } catch {
    if (fallbackModel) {
      return analyzeImageWithGemini({ ...params, model: fallbackModel });
    }
    throw new ProviderTransientError(
      "Gemini vision returned unparseable JSON; retrying may produce valid output."
    );
  }

  const validated = subjectAnalysisSchema.safeParse(parsed);
  if (!validated.success) {
    if (fallbackModel) {
      return analyzeImageWithGemini({ ...params, model: fallbackModel });
    }
    throw new ProviderTransientError(
      `Gemini vision analysis failed schema validation: ${validated.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}`
    );
  }

  return {
    analysis: validated.data,
    totalTokens: payload.usageMetadata?.totalTokenCount ?? 0,
  };
}
