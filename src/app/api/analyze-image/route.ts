import { NextRequest, NextResponse } from "next/server";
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

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      imageBase64?: string;
      mimeType?: string;
      fileName?: string;
      detailLevel?: DetailLevel;
      presetHint?: PresetKey;
    };

    const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    const detailLevel: DetailLevel = body.detailLevel || "standard";

    // If no API key or no image data (e.g. preset click), return realistic preset
    if (!apiKey || !body.imageBase64 || body.presetHint) {
      const key = pickPresetFromHint(body.presetHint, body.fileName);
      return NextResponse.json(PRESET_ANALYSES[key]);
    }

    const base64Clean = body.imageBase64.replace(/^data:[^;]+;base64,/, "");
    const mimeType = body.mimeType || "image/jpeg";
    const targetPartsCount =
      detailLevel === "simple" ? 4 : detailLevel === "detailed" ? 7 : 6;

    const prompt = `You are a master 3D papercraft architect for Kami 3D Papercraft Studio.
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

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
        apiKey
      )}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                {
                  inline_data: {
                    mime_type: mimeType,
                    data: base64Clean,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.3,
          },
        }),
      }
    );

    if (!geminiRes.ok) {
      const fallbackKey = pickPresetFromHint(undefined, body.fileName);
      return NextResponse.json(PRESET_ANALYSES[fallbackKey]);
    }

    const geminiJson = (await geminiRes.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    const textOutput =
      geminiJson.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    const parsed = JSON.parse(textOutput) as Record<string, unknown>;
    const normalized = normalizeGeminiPayload(parsed);

    if (!normalized) {
      const fallbackKey = pickPresetFromHint(undefined, body.fileName);
      return NextResponse.json(PRESET_ANALYSES[fallbackKey]);
    }

    return NextResponse.json(normalized);
  } catch {
    return NextResponse.json(PRESET_ANALYSES.corgi);
  }
}
