import type { AiProvider } from "@/lib/ai/types";
import { geminiProvider } from "@/lib/ai/gemini-provider";
import { openRouterProvider } from "@/lib/ai/openrouter-provider";
import { multiLlmProvider } from "@/lib/ai/provider-manager";

const PROVIDERS: Record<string, AiProvider> = {
  gemini: geminiProvider,
  openrouter: openRouterProvider,
  "multi-llm": multiLlmProvider,
};

/**
 * Defaults to automatic multi-provider fallback.
 * Set AI_PROVIDER to a specific provider only when needed.
 */
export function getActiveProvider(): AiProvider {
  const requestedId = process.env.AI_PROVIDER?.trim();

  if (requestedId && PROVIDERS[requestedId]) {
    return PROVIDERS[requestedId];
  }

  return multiLlmProvider;
}
