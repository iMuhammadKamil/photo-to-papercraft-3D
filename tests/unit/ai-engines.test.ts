import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ProviderPermanentError,
  ProviderTransientError,
  runWithProviderFailover,
  type ProviderAttemptUsage,
} from "@/server/ai/ai-gateway";
import { analyzeImageWithGemini } from "@/server/ai/vision-engine";
import { generateEducationalContent } from "@/server/ai/learning-engine";
import type { ResolvedAiProvider } from "@/server/ai/provider-registry";

// Unit tests are hermetic: provider health recording is best-effort telemetry
// that would otherwise open a real Prisma connection. With an unreachable
// DATABASE_URL the engine start blocks and these tests time out.
vi.mock("@/server/ai/provider-registry", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@/server/ai/provider-registry")
  >();
  return { ...actual, recordProviderHealth: vi.fn(async () => undefined) };
});

function provider(key: string, isBackup: boolean): ResolvedAiProvider {
  return {
    configId: `config-${key}`,
    engineType: "VISION",
    providerKey: key,
    displayName: key,
    apiKey: `key-${key}`,
    isBackup,
  };
}

function geminiVisionPayload(parts: Record<string, unknown>[]): Record<string, unknown> {
  return {
    candidates: [
      {
        content: {
          parts: [{ text: JSON.stringify({ ...parts[0] }) }],
        },
      },
    ],
    usageMetadata: { totalTokenCount: 421 },
  };
}

const VALID_ANALYSIS: Record<string, unknown> = {
  subjectName: "Pembroke Welsh Corgi",
  subjectCategory: "ANIMAL",
  summary: "A friendly herding dog with large ears and a fluffy coat.",
  difficulty: "Intermediate",
  estimatedBuildMinutes: 65,
  isEligibleForPapercraft: true,
  palette: ["#E07A38", "#F5EFE6"],
  parts: [
    {
      partCode: "A",
      name: "Body",
      role: "body",
      colorHex: "#E07A38",
      accentColorHex: "#F5EFE6",
      relativeDimensions: { width: 1.1, height: 0.8, depth: 1.4 },
      approximatePosition: { x: 0, y: 0, z: 0 },
    },
    {
      partCode: "B",
      name: "Head",
      role: "head",
      colorHex: "#E07A38",
      accentColorHex: "#FFF7EE",
      relativeDimensions: { width: 0.8, height: 0.7, depth: 0.7 },
      approximatePosition: { x: 0, y: 0.4, z: 0.4 },
    },
  ],
};

describe("Phase 4 vision engine", () => {
  it("returns a validated subject analysis and token usage on a well-formed response", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify(geminiVisionPayload([VALID_ANALYSIS])), { status: 200 })
    );

    const result = await analyzeImageWithGemini({
      imageBase64: "aGVsbG8=",
      mimeType: "image/jpeg",
      apiKey: "test-key",
      qualityLevel: "STANDARD",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result.totalTokens).toBe(421);
    expect(result.analysis.subjectName).toBe("Pembroke Welsh Corgi");
    expect(result.analysis.parts).toHaveLength(2);
    expect(result.analysis.parts[0].partCode).toBe("A");

    const [url, init] = (fetchImpl.mock.calls[0] ?? []) as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toContain("generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash");
    const headers = init.headers as Record<string, string>;
    expect(headers["x-goog-api-key"]).toBe("test-key");
    const body = JSON.parse(init.body as string);
    expect(body.contents[0].parts[1].inline_data.mime_type).toBe("image/jpeg");
  });

  it("preserves the eligibility verdict so the pipeline can reject unsuitable images", async () => {
    const rejected = {
      ...VALID_ANALYSIS,
      isEligibleForPapercraft: false,
      ineligibilityReason: "The image is a screenshot of a document, not a physical subject.",
    };
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify(geminiVisionPayload([rejected])), { status: 200 })
    );

    const result = await analyzeImageWithGemini({
      imageBase64: "aGVsbG8=",
      mimeType: "image/png",
      apiKey: "test-key",
      qualityLevel: "SIMPLE",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result.analysis.isEligibleForPapercraft).toBe(false);
    expect(result.analysis.ineligibilityReason).toContain("screenshot");
  });

  it("maps HTTP 401 to a permanent provider error and HTTP 503 to a transient one", async () => {
    const unauthorized = vi.fn(async () => new Response("unauthorized", { status: 401 }));
    await expect(
      analyzeImageWithGemini({
        imageBase64: "aGVsbG8=",
        mimeType: "image/jpeg",
        apiKey: "bad",
        qualityLevel: "STANDARD",
        fetchImpl: unauthorized as unknown as typeof fetch,
      })
    ).rejects.toBeInstanceOf(ProviderPermanentError);

    const overloaded = vi.fn(async () => new Response("overloaded", { status: 503 }));
    await expect(
      analyzeImageWithGemini({
        imageBase64: "aGVsbG8=",
        mimeType: "image/jpeg",
        apiKey: "k",
        qualityLevel: "STANDARD",
        fetchImpl: overloaded as unknown as typeof fetch,
      })
    ).rejects.toBeInstanceOf(ProviderTransientError);
  });

  it("treats schema-invalid JSON payloads as transient so callers may regenerate", async () => {
    const badSchema = { subjectName: "X" }; // missing required fields
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify(geminiVisionPayload([badSchema])), { status: 200 })
    );

    await expect(
      analyzeImageWithGemini({
        imageBase64: "aGVsbG8=",
        mimeType: "image/jpeg",
        apiKey: "k",
        qualityLevel: "STANDARD",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      })
    ).rejects.toBeInstanceOf(ProviderTransientError);
  });
});

describe("Phase 4 learning engine", () => {
  it("returns educational content covering every analyzed part", async () => {
    const content = {
      educationalOverview:
        "The Pembroke Welsh Corgi is a herding breed famous for its short legs and fox-like head.",
      parts: [
        {
          partCode: "A",
          name: "Body",
          description: "The long torso of the corgi.",
          functionText: "Houses the organs and supports herding movement.",
          materialText: "Fur over muscle and bone.",
          connectionsSummary: "Head (B) attaches at the front; legs at the bottom.",
          educationalFacts: "Corgis herd cattle by nipping at heels.",
        },
        {
          partCode: "B",
          name: "Head",
          description: "The fox-like head with large upright ears.",
          functionText: "Houses senses and expresses alertness.",
          materialText: "Fur over skull.",
          connectionsSummary: "Attaches to the body (A) at the neck.",
          educationalFacts: "Corgi ears stand upright from about 8 weeks of age.",
        },
      ],
    };
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(content) }] } }],
          usageMetadata: { totalTokenCount: 300 },
        }),
        { status: 200 }
      )
    );

    const result = await generateEducationalContent({
      analysis: {
        ...(VALID_ANALYSIS as unknown as Parameters<typeof generateEducationalContent>[0]["analysis"]),
      },
      apiKey: "k",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result.totalTokens).toBe(300);
    expect(result.content.parts.map((p) => p.partCode).sort()).toEqual(["A", "B"]);
    expect(result.content.educationalOverview).toContain("herding");
  });

  it("rejects content that misses analyzed parts (transient, regenerable)", async () => {
    const incomplete = {
      educationalOverview: "Overview.",
      parts: [
        {
          partCode: "A",
          name: "Body",
          description: "d",
          functionText: "f",
          materialText: "m",
          connectionsSummary: "c",
          educationalFacts: "facts",
        },
      ],
    };
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(incomplete) }] } }],
        }),
        { status: 200 }
      )
    );

    await expect(
      generateEducationalContent({
        analysis: VALID_ANALYSIS as unknown as Parameters<
          typeof generateEducationalContent
        >[0]["analysis"],
        apiKey: "k",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      })
    ).rejects.toThrow(/does not match analyzed parts/);
  });
});

describe("Provider failover gateway", () => {
  const attempts: ProviderAttemptUsage[] = [];

  beforeEach(() => {
    attempts.length = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("fails over from a transient primary failure to a working backup", async () => {
    const calls: string[] = [];
    const outcome = await runWithProviderFailover({
      providers: [provider("primary", false), provider("backup", true)],
      execute: async (p) => {
        calls.push(p.providerKey);
        if (p.providerKey === "primary") {
          throw new ProviderTransientError("upstream 503", 503);
        }
        return `ok:${p.providerKey}`;
      },
      onAttempt: (u) => {
        attempts.push(u);
      },
    });

    expect(outcome.value).toBe("ok:backup");
    expect(outcome.provider.providerKey).toBe("backup");
    expect(calls).toEqual(["primary", "backup"]);
    expect(attempts).toHaveLength(2);
    expect(attempts[0].succeeded).toBe(false);
    expect(attempts[1].succeeded).toBe(true);
    expect(attempts[1].isBackupFailover).toBe(true);
  });

  it("never switches providers on permanent failures (§4.2)", async () => {
    const calls: string[] = [];
    await expect(
      runWithProviderFailover({
        providers: [provider("primary", false), provider("backup", true)],
        execute: async (p) => {
          calls.push(p.providerKey);
          throw new ProviderPermanentError({
            message: "invalid credentials",
            httpStatus: 401,
            errorCode: "VISION_PROVIDER_HTTP_401",
          });
        },
        onAttempt: (u) => {
          attempts.push(u);
        },
      })
    ).rejects.toBeInstanceOf(ProviderPermanentError);

    expect(calls).toEqual(["primary"]);
    expect(attempts).toHaveLength(1);
  });

  it("surfaces the last transient error when every provider fails", async () => {
    await expect(
      runWithProviderFailover({
        providers: [provider("a", false), provider("b", true)],
        execute: async () => {
          throw new ProviderTransientError("network down", null);
        },
      })
    ).rejects.toThrow(/network down/);
  });

  it("records token usage returned by toUsage", async () => {
    const outcome = await runWithProviderFailover({
      providers: [provider("solo", false)],
      execute: async () => ({ value: 1, units: 77 }),
      toUsage: (v) => ({ unitsConsumed: v.units }),
      onAttempt: (u) => {
        attempts.push(u);
      },
    });
    expect(outcome.attempts[0].unitsConsumed).toBe(77);
    expect(outcome.attempts[0].succeeded).toBe(true);
  });
});
