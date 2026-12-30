import { NextRequest, NextResponse } from "next/server";
import { UPLOAD_CONSTRAINTS } from "@/server/config/constants";
import {
  GEMINI_MODEL,
  isRetryableGeminiStatus,
  nextGeminiFallbackModel,
} from "@/server/ai/gemini-model";
import {
  extractGeminiResponseText,
  parseGeminiJsonObject,
  type GeminiGenerateResponse,
} from "@/server/ai/gemini-json";
import { RateLimitError, ValidationError } from "@/server/http/errors";
import { readBodyWithCap } from "@/server/http/read-body-with-cap";
import { getClientIp } from "@/server/http/request-utils";
import { enforceRequestRateLimit } from "@/server/security/rate-limit";
import { MAX_ANALYZE_IMAGE_BODY_BYTES } from "@/server/http/request-body-limit";
import { validateUploadedImageBuffer } from "@/server/security/file-validator";
import { PRESET_ANALYSES, PresetKey } from "@/data/presets";
import { AnalysisResult, AnalyzedPartSpec, DetailLevel } from "@/types/papercraft";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

function pickPresetFromHint(
  presetHint?: string,
  fileName?: string
): PresetKey {
  const hint = `${presetHint ?? ""} ${fileName ?? ""}`.toLowerCase();
  if (hint.includes("fox") || hint.includes("vulpine")) return "fox";
  if (hint.includes("cat") || hint.includes("kitty") || hint.includes("feline")) {
    return "cat";
  }
  if (hint.includes("corgi") || hint.includes("dog") || hint.includes("pup")) {
    return "corgi";
  }
  if (fileName) {
    const keys: PresetKey[] = ["corgi", "fox", "cat"];
    return keys[fileName.length % keys.length];
  }
  return "corgi";
}

function normalizeGeminiPayload(raw: Record<string, unknown>): AnalysisResult | null {
  const subjectName =
    typeof raw.subjectName === "string" && raw.subjectName.trim()
      ? raw.subjectName.trim()
      : null;
  const partsRaw = Array.isArray(raw.partsList) ? raw.partsList : null;
  if (!subjectName || !partsRaw || partsRaw.length === 0) return null;

  const difficultyRaw = String(raw.difficulty ?? "Intermediate");
  const difficulty: AnalysisResult["difficulty"] =
    difficultyRaw === "Beginner" || difficultyRaw === "Master"
      ? difficultyRaw
      : "Intermediate";

  const estimatedBuildTime =
    typeof raw.estimatedBuildTime === "string" && raw.estimatedBuildTime.trim()
      ? raw.estimatedBuildTime.trim()
      : "50 min";

  const summary =
    typeof raw.summary === "string" && raw.summary.trim()
      ? raw.summary.trim()
      : undefined;

  const partsList: AnalyzedPartSpec[] = partsRaw.slice(0, 8).map((item, idx) => {
    const p = item as Record<string, unknown>;
    const dims = (p.dimensions ?? {}) as Record<string, unknown>;
    const shapeTypeRaw = String(p.shapeType ?? "box");
    const validShapes = ["box", "tapered-box", "prism", "ear-pair", "legs"];
    const shapeType = validShapes.includes(shapeTypeRaw)
      ? (shapeTypeRaw as AnalyzedPartSpec["shapeType"])
      : "box";

    const roleRaw = typeof p.role === "string" ? p.role : undefined;
    const validRoles = [
      "body",
      "chest",
      "head",
      "snout",
      "cheek-left",
      "cheek-right",
      "ears",
      "ear-left",
      "ear-right",
      "legs",
      "leg-fl",
      "leg-fr",
      "leg-bl",
      "leg-br",
      "tail",
      "tail-tip",
      "accent",
    ];
    const role =
      roleRaw && validRoles.includes(roleRaw)
        ? (roleRaw as AnalyzedPartSpec["role"])
        : undefined;

    const foldSteps = Array.isArray(p.foldSteps)
      ? p.foldSteps.map(String).filter(Boolean)
      : ["Score mountain folds cleanly and glue interior tabs."];

    return {
      letter:
        typeof p.letter === "string" && p.letter.trim()
          ? p.letter.trim().slice(0, 1).toUpperCase()
          : LETTERS[idx % LETTERS.length],
      name:
        typeof p.name === "string" && p.name.trim()
          ? p.name.trim()
          : `Component ${LETTERS[idx % LETTERS.length]}`,
      color:
        typeof p.color === "string" && /^#[0-9A-Fa-f]{6}$/.test(p.color)
          ? p.color
          : "#E07A38",
      accentColor:
        typeof p.accentColor === "string" && /^#[0-9A-Fa-f]{6}$/.test(p.accentColor)
          ? p.accentColor
          : "#F5EFE6",
      shapeType,
      role,
      dimensions: {
        width: Number(dims.width) > 0 ? Number(dims.width) : 0.75,
        height: Number(dims.height) > 0 ? Number(dims.height) : 0.65,
        depth: Number(dims.depth) > 0 ? Number(dims.depth) : 0.75,
      },
      foldSteps,
    };
  });

  return {
    subjectName,
    summary,
    difficulty,
    estimatedBuildTime,
    partsList,
    source: "gemini",
  };
}


const ANALYZE_IMAGE_RATE_LIMIT = { limit: 20, windowMs: 60_000 } as const;

export async function POST(request: NextRequest) {
  try {
    // Cost-control rate limit: this endpoint proxies the paid vision model
    // whenever GEMINI_API_KEY is configured.
    await enforceRequestRateLimit(
      getClientIp(request),
      { bucket: "analyze-image", ...ANALYZE_IMAGE_RATE_LIMIT }
    );

    let body: {
      imageBase64?: string;
      mimeType?: string;
      fileName?: string;
      detailLevel?: DetailLevel;
      presetHint?: PresetKey;
    };

    // Body size limit enforced on the stream BEFORE any JSON parsing.
    // Fast path: an over-limit Content-Length is rejected without reading.
    // A missing Content-Length is NOT rejected — the streamed cap below
    // still guarantees the limit against the actual body.
    const contentLengthHeader = request.headers.get("content-length");
    const declaredContentLength = contentLengthHeader
      ? Number(contentLengthHeader)
      : null;
    if (
      declaredContentLength !== null &&
      Number.isFinite(declaredContentLength) &&
      declaredContentLength > MAX_ANALYZE_IMAGE_BODY_BYTES
    ) {
      return NextResponse.json(
        { error: "Request body exceeds the maximum permitted size." },
        { status: 413 }
      );
    }

    const readResult = await readBodyWithCap(
      request.body,
      MAX_ANALYZE_IMAGE_BODY_BYTES
    );
    if (!readResult.ok) {
      return NextResponse.json(
        { error: "Request body exceeds the maximum permitted size." },
        { status: 413 }
      );
    }

    try {
      body = readResult.text
        ? (JSON.parse(readResult.text) as typeof body)
        : {};
    } catch {
      return NextResponse.json({ error: "Invalid JSON request." }, { status: 400 });
    }

    const detailLevel = body.detailLevel || "standard";
    if (!["simple", "standard", "detailed"].includes(detailLevel)) {
      return NextResponse.json({ error: "Invalid detail level." }, { status: 400 });
    }

    // Preserve the existing preset-only workflow.
    if (!body.imageBase64 && body.presetHint) {
      const key = pickPresetFromHint(body.presetHint, body.fileName);
      return NextResponse.json(PRESET_ANALYSES[key]);
    }

    if (typeof body.imageBase64 !== "string" || !body.imageBase64) {
      return NextResponse.json({ error: "An image is required." }, { status: 400 });
    }

    // Require a proper Data URL and an explicitly supported MIME type.
    const dataUrlMatch = body.imageBase64.match(
      /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/
    );

    if (!dataUrlMatch) {
      return NextResponse.json({ error: "Invalid image data URL or unsupported image format." }, { status: 400 });
    }

    const declaredMime = dataUrlMatch[1];
    const base64Clean = dataUrlMatch[2];

    if (
      !UPLOAD_CONSTRAINTS.ALLOWED_IMAGE_MIME_TYPES.includes(
        declaredMime as (typeof UPLOAD_CONSTRAINTS.ALLOWED_IMAGE_MIME_TYPES)[number]
      )
    ) {
      return NextResponse.json({ error: "Unsupported image format." }, { status: 400 });
    }

    if (body.mimeType && body.mimeType.toLowerCase() !== declaredMime) {
      return NextResponse.json({ error: "Image MIME type does not match its data URL." }, { status: 400 });
    }

    const maxBase64Length = Math.ceil(UPLOAD_CONSTRAINTS.MAX_FILE_SIZE_BYTES / 3) * 4;

    if (
      base64Clean.length > maxBase64Length ||
      base64Clean.length % 4 !== 0 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64Clean)
    ) {
      return NextResponse.json({ error: "Invalid or oversized Base64 image data." }, { status: 400 });
    }

    const imageBuffer = Buffer.from(base64Clean, "base64");

    if (imageBuffer.toString("base64") !== base64Clean) {
      return NextResponse.json({ error: "Malformed Base64 image data." }, { status: 400 });
    }

    // Shared binary validation checks size, minimum length and actual file signature.
    const validated = validateUploadedImageBuffer(imageBuffer, declaredMime);
    const mimeType = validated.detectedMimeType;

    const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;

    if (!apiKey) {
      return NextResponse.json(
        { error: "Image analysis service is not configured." },
        { status: 503 }
      );
    }

    const targetPartsCount =
      detailLevel === "simple" ? 4 : detailLevel === "detailed" ? 7 : 6;

    const prompt = `You are a master 3D papercraft architect for Foldify.
Analyze the uploaded photo and decompose the subject into ${targetPartsCount} low-poly papercraft geometric modules that can be printed on cardstock, cut, folded, and glued.

Return ONLY valid JSON matching this exact structure:
{
  "subjectName": "Concise subject name (e.g. Pembroke Welsh Corgi or Red Woodland Fox)",
  "summary": "Friendly 1-sentence visual description of the sculpted paper model.",
  "difficulty": "Beginner" | "Intermediate" | "Master",
  "estimatedBuildTime": "e.g. 55 min",
  "partsList": [
    {
      "letter": "A",
      "name": "Short part name",
      "color": "#HEXCOL",
      "accentColor": "#HEXCOL",
      "shapeType": "box" | "tapered-box" | "prism" | "ear-pair" | "legs",
      "role": "body" | "chest" | "head" | "snout" | "ears" | "ear-left" | "ear-right" | "legs" | "leg-fl" | "leg-fr" | "leg-bl" | "leg-br" | "tail" | "tail-tip" | "accent",
      "dimensions": { "width": 0.85, "height": 0.72, "depth": 1.3 },
      "foldSteps": ["Clear 1-2 sentence folding and gluing instruction referencing parent part letters like Body (A)..."]
    }
  ]
}
Keep dimensions between 0.22 and 1.5 so the modular parts fit together proportionally in 3D space.`;

    let geminiRes: Response;
    const callGemini = (model: string) =>
      fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/" +
          encodeURIComponent(model) +
          ":generateContent?key=" +
          encodeURIComponent(apiKey),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{
              parts: [
                { text: prompt },
                { inline_data: { mime_type: mimeType, data: base64Clean } }
              ]
            }],
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0.3
            }
          })
        }
      );

    try {
      let currentModel: string | null = GEMINI_MODEL;
      geminiRes = await callGemini(currentModel);
      while (isRetryableGeminiStatus(geminiRes.status)) {
        currentModel = nextGeminiFallbackModel(currentModel);
        if (!currentModel) break;
        geminiRes = await callGemini(currentModel);
      }
    } catch {
      return NextResponse.json(
        { error: "Image analysis service is temporarily unavailable. Please try again." },
        { status: 503 }
      );
    }

    if (!geminiRes.ok) {
      return NextResponse.json(
        { error: "Image analysis provider could not process this request." },
        { status: 503 }
      );
    }

    let geminiJson: GeminiGenerateResponse;

    try {
      geminiJson = await geminiRes.json();
    } catch {
      return NextResponse.json(
        { error: "Image analysis provider returned an invalid response." },
        { status: 502 }
      );
    }

    const textOutput = extractGeminiResponseText(geminiJson);

    let parsed: Record<string, unknown>;

    try {
      parsed = parseGeminiJsonObject(textOutput) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { error: "Image analysis provider returned an unreadable result." },
        { status: 502 }
      );
    }

    const normalized = normalizeGeminiPayload(parsed);

    if (!normalized) {
      return NextResponse.json(
        { error: "This image could not be converted into a usable model. Please try another image." },
        { status: 422 }
      );
    }

    return NextResponse.json(normalized);
  } catch (error) {
    if (error instanceof RateLimitError) {
      return NextResponse.json(
        { error: "Too many image analyses. Please wait a moment and try again." },
        { status: 429, headers: { "Retry-After": String(error.retryAfterSeconds) } }
      );
    }
    if (error instanceof ValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("analyze-image failed:", error instanceof Error ? `${error.name}: ${error.message}` : "unknown");

    return NextResponse.json(
      { error: "An unexpected image analysis error occurred." },
      { status: 500 }
    );
  }
}
