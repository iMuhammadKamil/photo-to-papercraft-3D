export const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash";
export const GEMINI_FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
] as const;
export const GEMINI_FALLBACK_MODEL = GEMINI_FALLBACK_MODELS[0];

export function nextGeminiFallbackModel(currentModel: string): string | null {
  const chain = [GEMINI_MODEL, ...GEMINI_FALLBACK_MODELS.filter((m) => m !== GEMINI_MODEL)];
  const idx = chain.indexOf(currentModel);
  if (idx === -1) return GEMINI_FALLBACK_MODELS[0] ?? null;
  return chain[idx + 1] ?? null;
}
