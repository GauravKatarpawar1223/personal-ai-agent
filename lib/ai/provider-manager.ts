import type { AiProvider, AiReply } from "@/lib/ai/types";
import { AiProviderError } from "@/lib/ai/types";
import { geminiProvider } from "@/lib/ai/gemini-provider";
import { openRouterProvider } from "@/lib/ai/openrouter-provider";

const PROVIDERS: AiProvider[] = [
  geminiProvider,
  openRouterProvider,
];

function canFallback(error: unknown): boolean {
  if (!(error instanceof AiProviderError)) {
    return true;
  }

  const status = error.status;

  return (
    status === 401 ||
    status === 403 ||
    status === 402 ||
    status === 408 ||
    status === 429 ||
    status >= 500
  );
}

export const multiLlmProvider: AiProvider = {
  id: "multi-llm",
  displayName: "Multi-LLM Provider",

  isConfigured() {
    return PROVIDERS.some((provider) => provider.isConfigured());
  },

  async generateReply({ systemPrompt, history }): Promise<AiReply> {
    const availableProviders = PROVIDERS.filter((provider) =>
      provider.isConfigured()
    );

    if (availableProviders.length === 0) {
      throw new AiProviderError(
        "No AI provider is configured. Add a Gemini or OpenRouter API key.",
        501
      );
    }

    let lastError: unknown;

    for (const provider of availableProviders) {
      try {
        return await provider.generateReply({
          systemPrompt,
          history,
        });
      } catch (error) {
        lastError = error;

        if (!canFallback(error)) {
          throw error;
        }
      }
    }

    if (lastError instanceof AiProviderError) {
      throw lastError;
    }

    throw new AiProviderError(
      "All configured AI providers are currently unavailable.",
      502
    );
  },
};
