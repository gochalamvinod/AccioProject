import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGoogleVertex } from "@ai-sdk/google-vertex";

export interface LlmSelection {
  model: ReturnType<ReturnType<typeof createGoogleGenerativeAI>>;
  provider: "gemini" | "vertex";
  modelId: string;
}

export function isLlmConfigured(): boolean {
  const provider = (process.env.LLM_PROVIDER ?? "gemini").toLowerCase() === "vertex" ? "vertex" : "gemini";
  if (provider === "vertex") {
    return Boolean(process.env.GOOGLE_VERTEX_API_KEY || process.env.GEMINI_API_KEY);
  }
  return Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_VERTEX_API_KEY);
}

export function getLlmModel(): LlmSelection {
  const provider = (process.env.LLM_PROVIDER ?? "gemini").toLowerCase() === "vertex" ? "vertex" : "gemini";
  const modelId = process.env.LLM_MODEL?.trim() || "gemini-3.5-flash-lite";

  if (provider === "vertex") {
    const apiKey = process.env.GOOGLE_VERTEX_API_KEY || process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("GOOGLE_VERTEX_API_KEY is not set.");
    }
    const vertex = createGoogleVertex({ apiKey });
    return {
      model: vertex(modelId) as unknown as LlmSelection["model"],
      provider: "vertex",
      modelId,
    };
  }

  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_VERTEX_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not set.");
  }
  const google = createGoogleGenerativeAI({ apiKey });
  return {
    model: google(modelId),
    provider: "gemini",
    modelId,
  };
}

// Conservative published list-rate estimate for eval reporting (USD per 1M tokens).
export function estimateCostUsd(
  inputTokens: number,
  outputTokens: number,
  modelId: string
): number {
  const isLite = modelId.includes("flash-lite");
  const inPerM = isLite ? 0.1 : 0.3;
  const outPerM = isLite ? 0.4 : 2.5;
  return (inputTokens / 1_000_000) * inPerM + (outputTokens / 1_000_000) * outPerM;
}
