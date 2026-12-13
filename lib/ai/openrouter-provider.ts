
import type {
  AiHistoryMessage,
  AiProvider,
  AiReply,
} from "@/lib/ai/types";
import { AiProviderError } from "@/lib/ai/types";

interface OpenRouterApiError {
  code?: number;
  message?: string;
}

interface OpenRouterResponse {
  id?: string;
  model?: string;
  error?: OpenRouterApiError;
  choices?: Array<{
    error?: OpenRouterApiError;
    finish_reason?: string | null;
    message?: {
      content?: string | Array<{ type?: string; text?: string }> | null;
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
            max_tokens: 2048,
          }),
        }
      );
    } catch {
      throw new AiProviderError(
        "Unable to connect to OpenRouter. Please try again.",
        502
      );
    }

    const rawBody = await response.text();

    let data: OpenRouterResponse;

    try {
      data = JSON.parse(rawBody) as OpenRouterResponse;
    } catch {
      throw new AiProviderError(
        "OpenRouter returned an invalid response.",
        response.ok ? 502 : response.status
      );
    }

    if (!response.ok) {
      const apiError = data.error;

      throw new AiProviderError(
        apiError?.message?.slice(0, 250) ||
          `OpenRouter request failed (${response.status}).`,
        response.status
      );
    }

    const choice = data.choices?.[0];

    const apiError = data.error ?? choice?.error;

    if (apiError) {
      throw new AiProviderError(
        apiError.message?.slice(0, 250) ||
          "OpenRouter model generation failed.",
        apiError.code ?? 502
      );
    }

    const content = choice?.message?.content;

    const text =
      typeof content === "string"
        ? content.trim()
        : Array.isArray(content)
          ? content
              .filter((part) => part.type === "text" && part.text)
              .map((part) => part.text)
              .join("\n")
              .trim()
          : "";

    if (!text) {
      const reason = choice?.finish_reason;

      throw new AiProviderError(
        reason === "length"
          ? "OpenRouter used its output token limit before producing an answer."
          : reason === "content_filter"
            ? "OpenRouter could not provide a response because of a content filter."
            : "OpenRouter returned no text. Try another free model or retry later.",
        502
      );
    }

    return {
      text,
      usedWebSearch: false,
    };
  },
};
  
