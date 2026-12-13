import type {
  AiHistoryMessage,
  AiProvider,
  AiReply,
} from "@/lib/ai/types";
import { AiProviderError } from "@/lib/ai/types";

interface OpenRouterResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
}

export const openRouterProvider: AiProvider = {
  id: "openrouter",
  displayName: "OpenRouter",

  isConfigured() {
    return Boolean(process.env.OPENROUTER_API_KEY);
  },

  async generateReply({ systemPrompt, history }): Promise<AiReply> {
    const apiKey = process.env.OPENROUTER_API_KEY;

    if (!apiKey) {
      throw new AiProviderError(
        "OpenRouter is not configured. Set OPENROUTER_API_KEY on the server.",
        501
      );
    }

    const messages = [
      { role: "system", content: systemPrompt },
      ...history.map((message: AiHistoryMessage) => ({
        role:
          message.role === "agent"
            ? "assistant"
            : message.role === "system"
              ? "system"
              : "user",
        content: message.content,
      })),
    ];

    let response: Response;

    try {
      response = await fetch(
        "https://openrouter.ai/api/v1/chat/completions",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: "openrouter/free",
            messages,
            max_tokens: 1024,
          }),
        }
      );
    } catch {
      throw new AiProviderError(
        "Unable to connect to OpenRouter. Please try again.",
        502
      );
    }

    if (!response.ok) {
      const status = response.status;

      throw new AiProviderError(
        status === 401 || status === 403
          ? "OpenRouter authentication failed. Check the server API key."
          : status === 402
            ? "OpenRouter account quota or payment limit reached."
            : status === 429
              ? "OpenRouter rate limit reached. Try another provider."
              : `OpenRouter request failed (${status}).`,
        status
      );
    }

    let data: OpenRouterResponse;

    try {
      data = (await response.json()) as OpenRouterResponse;
    } catch {
      throw new AiProviderError(
        "OpenRouter returned an invalid response.",
        502
      );
    }

    const text = data.choices?.[0]?.message?.content?.trim();

    if (!text) {
      throw new AiProviderError(
        "OpenRouter returned an empty response.",
        502
      );
    }

    return {
      text,
      usedWebSearch: false,
    };
  },
};
