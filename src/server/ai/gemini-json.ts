/**
 * Robust JSON extraction & normalization for Gemini structured responses.
 *
 * Handles:
 * - Multi-part Gemini responses (filtering out `thought: true` reasoning parts)
 * - Markdown ```json ... ``` fences (with or without surrounding prose)
 * - Leading/trailing explanatory text outside the outermost JSON object
 * - Trailing commas before `}` or `]`
 */

export interface GeminiCandidatePart {
  text?: string;
  thought?: boolean;
}

export interface GeminiCandidate {
  content?: { parts?: GeminiCandidatePart[] };
  finishReason?: string;
}

export interface GeminiGenerateResponse {
  candidates?: GeminiCandidate[];
  usageMetadata?: { totalTokenCount?: number };
  error?: { code?: number; message?: string; status?: string };
}

/**
 * Extracts the model's answer text from a Gemini response, skipping
 * `thought: true` reasoning parts when non-thought text parts exist.
 */
export function extractGeminiResponseText(payload: GeminiGenerateResponse): string {
  const parts = payload.candidates?.[0]?.content?.parts ?? [];
  const answerParts = parts
    .filter((p) => !p.thought && typeof p.text === "string" && p.text.trim().length > 0)
    .map((p) => p.text as string);

  if (answerParts.length > 0) {
    return answerParts.join("\n").trim();
  }

  return parts
    .filter((p) => typeof p.text === "string")
    .map((p) => p.text as string)
    .join("\n")
    .trim();
}

/**
 * Finds the first balanced JSON object `{ ... }` in `input`, respecting
 * quoted string literals and escape sequences.
 */
function extractBalancedJsonObject(input: string): string | null {
  const start = input.indexOf("{");
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < input.length; i++) {
    const ch = input[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return input.slice(start, i + 1);
      }
    }
  }

  return null;
}

function stripTrailingCommas(json: string): string {
  return json.replace(/,\s*([}\]])/g, "$1");
}

function tryParse(candidate: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(candidate) };
  } catch {
    try {
      return { ok: true, value: JSON.parse(stripTrailingCommas(candidate)) };
    } catch {
      return { ok: false };
    }
  }
}

/**
 * Parses a JSON object from raw Gemini text, tolerating markdown code fences,
 * surrounding prose, and trailing commas. Throws if no valid JSON object exists.
 */
export function parseGeminiJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("Empty Gemini response.");
  }

  // 1. Direct parse (fast path for clean responseMimeType: application/json)
  const direct = tryParse(trimmed);
  if (direct.ok && direct.value !== null && typeof direct.value === "object") {
    return direct.value;
  }

  // 2. Extract from markdown ```json ... ``` or ``` ... ``` block
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    const fenced = tryParse(fenceMatch[1].trim());
    if (fenced.ok && fenced.value !== null && typeof fenced.value === "object") {
      return fenced.value;
    }
  }

  // 3. Extract outermost balanced `{ ... }` object from mixed prose/fences
  const balanced = extractBalancedJsonObject(trimmed);
  if (balanced) {
    const parsedBalanced = tryParse(balanced);
    if (
      parsedBalanced.ok &&
      parsedBalanced.value !== null &&
      typeof parsedBalanced.value === "object"
    ) {
      return parsedBalanced.value;
    }
  }

  throw new Error("Gemini response did not contain a valid JSON object.");
}
