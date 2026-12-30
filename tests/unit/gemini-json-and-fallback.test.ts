import { describe, expect, it, vi } from "vitest";
import {
  extractGeminiResponseText,
  parseGeminiJsonObject,
} from "@/server/ai/gemini-json";
import { generateEducationalContent } from "@/server/ai/learning-engine";
import type { SubjectAnalysis } from "@/server/ai/vision-engine";
import { ProviderTransientError } from "@/server/ai/ai-gateway";

const SAMPLE_ANALYSIS: SubjectAnalysis = {
  subjectName: "African Bush Elephant",
  subjectCategory: "ANIMAL",
  summary: "A sculpted low-poly elephant with trunk, tusks, and large ears.",
  difficulty: "Intermediate",
  estimatedBuildMinutes: 55,
  isEligibleForPapercraft: true,
  palette: ["#7a7d80", "#f2efe9"],
  parts: [
    {
      partCode: "A",
      name: "Torso",
      role: "body",
      colorHex: "#7a7d80",
      accentColorHex: "#66696c",
      relativeDimensions: { width: 1.0, height: 0.9, depth: 1.4 },
      approximatePosition: { x: 0, y: 0, z: 0 },
    },
    {
      partCode: "B",
      name: "Head",
      role: "head",
      colorHex: "#7a7d80",
      accentColorHex: "#f2efe9",
      relativeDimensions: { width: 0.7, height: 0.7, depth: 0.7 },
      approximatePosition: { x: 0, y: 0.4, z: 0.8 },
    },
  ],
};

const VALID_LEARNING_JSON = JSON.stringify({
  educationalOverview:
    "African bush elephants are the largest land mammals on Earth, known for their prehensile trunks and large thermoregulatory ears.",
  parts: [
    {
      partCode: "A",
      name: "Torso",
      description: "Central body shell supporting the legs and head.",
      functionText: "Houses vital organs and anchors limb muscles.",
      materialText: "Thick wrinkled skin over muscle and ribcage.",
      connectionsSummary: "Connects to Head (B) at the front.",
      educationalFacts: "An adult elephant weighs between 4,000 and 6,000 kg.",
    },
    {
      partCode: "B",
      name: "Head",
      description: "Front sculpted head block.",
      functionText: "Houses the brain and supports ears, tusks, and trunk.",
      materialText: "Honeycombed lightweight skull bone.",
      connectionsSummary: "Attaches to the front of Torso (A).",
      educationalFacts: "Elephant skulls have air pockets that reduce weight.",
    },
  ],
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Gemini JSON extraction and learning engine resilience", () => {
  it("extracts non-thought answer text from Gemini thinking responses", () => {
    const text = extractGeminiResponseText({
      candidates: [
        {
          content: {
            parts: [
              { thought: true, text: "Let me plan the JSON carefully..." },
              { thought: false, text: '{"ok":true}' },
            ],
          },
        },
      ],
    });
    expect(text).toBe('{"ok":true}');
  });

  it("parses JSON wrapped in markdown fences, surrounding prose, and trailing commas", () => {
    const messy = `Here is the structured response:\n\`\`\`json\n{\n  "educationalOverview": "Elephants are mammals.",\n  "parts": [{"partCode": "A",},],\n}\n\`\`\`\nHope that helps!`;
    const parsed = parseGeminiJsonObject(messy) as {
      educationalOverview: string;
      parts: Array<{ partCode: string }>;
    };
    expect(parsed.educationalOverview).toBe("Elephants are mammals.");
    expect(parsed.parts[0].partCode).toBe("A");
  });

  it("recovers via fallback model when primary model returns truncated JSON", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          candidates: [
            {
              finishReason: "MAX_TOKENS",
              content: {
                parts: [{ text: '{"educationalOverview":"Truncated mid-stream' }],
              },
            },
          ],
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          candidates: [
            {
              finishReason: "STOP",
              content: {
                parts: [
                  { thought: true, text: "Thinking through elephant anatomy..." },
                  { thought: false, text: `\`\`\`json\n${VALID_LEARNING_JSON}\n\`\`\`` },
                ],
              },
            },
          ],
          usageMetadata: { totalTokenCount: 410 },
        })
      );

    const result = await generateEducationalContent({
      analysis: SAMPLE_ANALYSIS,
      apiKey: "test-key",
      fetchImpl: fetchMock,
      model: "gemini-3.5-flash",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.content.parts).toHaveLength(2);
    expect(result.content.parts.map((p) => p.partCode)).toEqual(["A", "B"]);
    expect(result.totalTokens).toBe(410);
  });

  it("recovers via fallback model on HTTP 503", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: { message: "Overloaded" } }, 503))
      .mockResolvedValueOnce(
        jsonResponse({
          candidates: [
            {
              finishReason: "STOP",
              content: { parts: [{ text: VALID_LEARNING_JSON }] },
            },
          ],
          usageMetadata: { totalTokenCount: 250 },
        })
      );

    const result = await generateEducationalContent({
      analysis: SAMPLE_ANALYSIS,
      apiKey: "test-key",
      fetchImpl: fetchMock,
      model: "gemini-3.5-flash",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.content.educationalOverview).toContain("African bush elephants");
  });

  it("throws ProviderTransientError when all fallback models return malformed JSON", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () =>
      jsonResponse({
        candidates: [
          {
            finishReason: "MAX_TOKENS",
            content: { parts: [{ text: "{ broken json" }] },
          },
        ],
      })
    );

    await expect(
      generateEducationalContent({
        analysis: SAMPLE_ANALYSIS,
        apiKey: "test-key",
        fetchImpl: fetchMock,
        model: "gemini-3.1-flash-lite-preview",
      })
    ).rejects.toBeInstanceOf(ProviderTransientError);
  });
});
