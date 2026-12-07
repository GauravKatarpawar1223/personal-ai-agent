import { getActiveProvider } from "@/lib/ai";
import {
  AiProviderError,
  type AiHistoryMessage,
} from "@/lib/ai/types";

import {
  BrainModelError,
  type BrainModel,
  type BrainModelRequest,
  type BrainModelResponse,
} from "./brain-model";

/**
 * Connects the existing application AI provider
 * to the provider-independent Universal Brain.
 *
 * This adapter does not execute tasks or tools.
 */
export const brainModelAdapter: BrainModel = {
  get id() {
    return getActiveProvider().id;
  },

  get displayName() {
    return getActiveProvider().displayName;
  },

  isConfigured() {
    return getActiveProvider().isConfigured();
  },

  async generate(
    request: BrainModelRequest,
  ): Promise<BrainModelResponse> {
    const provider = getActiveProvider();

    if (!provider.isConfigured()) {
      throw new BrainModelError(
        "The AI provider is not configured.",
        501,
        false,
      );
    }

    const systemPrompt = [
      request.systemInstruction,
      "",
      "OUTPUT REQUIREMENTS:",
      "- Return only valid JSON.",
      "- Do not use Markdown code fences.",
      "- Do not include explanations outside the JSON.",
      "- Follow the requested Universal Brain contract exactly.",
    ].join("\n");

    const history: AiHistoryMessage[] = request.messages.map(
      (message) => ({
        role: message.role === "assistant" ? "agent" : "user",
        content: message.content,
      }),
    );

    try {
      const reply = await provider.generateReply({
        systemPrompt,
        history,
      });

      if (
        typeof reply.text !== "string" ||
        reply.text.trim().length === 0
      ) {
        throw new BrainModelError(
          "The AI provider returned an empty response.",
          502,
          true,
        );
      }

      return {
        text: reply.text,
        providerId: provider.id,
        modelId: `${provider.id}:default`,
      };
    } catch (error) {
      if (error instanceof BrainModelError) {
        throw error;
      }

      if (error instanceof AiProviderError) {
        const retryable =
          error.status === 408 ||
          error.status === 429 ||
          error.status >= 500;

        throw new BrainModelError(
          error.message,
          error.status,
          retryable,
        );
      }

      throw new BrainModelError(
        "The Brain model request failed.",
        502,
        true,
      );
    }
  },
};
