
import type { BrainResult } from "./brain-contract";
import { validateBrainResult } from "./brain-contract";

import {
  BrainModelError,
  type BrainModel,
  type BrainModelMessage,
} from "./brain-model";

import {
  buildBrainSystemInstruction,
  type BrainCapabilityForPrompt,
} from "./brain-prompt";

export type BrainEngineErrorCode =
  | "model_not_configured"
  | "model_error"
  | "invalid_json"
  | "invalid_contract";

export interface BrainEngineSuccess {
  success: true;
  result: BrainResult;
  model: {
    providerId: string;
    modelId: string;
  };
}

export interface BrainEngineFailure {
  success: false;
  code: BrainEngineErrorCode;
  message: string;
  retryable: boolean;
  validationErrors?: string[];
}

export type BrainEngineResponse =
  | BrainEngineSuccess
  | BrainEngineFailure;

export interface RunBrainInput {
  model: BrainModel;
  messages: BrainModelMessage[];
  capabilities: BrainCapabilityForPrompt[];
}

/**
 * Runs the reasoning stage of the Universal Agent Brain.
 *
 * This function:
 * 1. Checks model configuration.
 * 2. Builds universal reasoning instructions.
 * 3. Sends conversation context to the model.
 * 4. Parses the model's JSON response.
 * 5. Validates the response against BrainResult.
 *
 * It does NOT execute actions or grant permissions.
 */
export async function runBrain(
  input: RunBrainInput,
): Promise<BrainEngineResponse> {
  const { model, messages, capabilities } = input;

  if (!model.isConfigured()) {
    return {
      success: false,
      code: "model_not_configured",
      message: "The Brain model is not configured.",
      retryable: false,
    };
  }

  if (messages.length === 0) {
    return {
      success: false,
      code: "model_error",
      message: "At least one conversation message is required.",
      retryable: false,
    };
  }

  const systemInstruction =
    buildBrainSystemInstruction(capabilities);

  try {
    const response = await model.generate({
      systemInstruction,
      messages,
      responseFormat: "json",
      temperature: 0.1,
      maxOutputTokens: 8192,
    });

    let parsed: unknown;

    try {
      parsed = JSON.parse(response.text.trim());
    } catch {
      return {
        success: false,
        code: "invalid_json",
        message: "The model returned an invalid JSON response.",
        retryable: true,
      };
    }

    const validation = validateBrainResult(parsed);
    const validatedResult = validation.data;

    if (!validation.valid || !validatedResult) {
      return {
        success: false,
        code: "invalid_contract",
        message: "The model response does not match the Brain contract.",
        retryable: true,
        validationErrors: validation.errors,
      };
    }

    return {
      success: true,
      result: validatedResult,
      model: {
        providerId: response.providerId,
        modelId: response.modelId,
      },
    };
  } catch (error) {
    if (error instanceof BrainModelError) {
      return {
        success: false,
        code: "model_error",
        message: error.message,
        retryable: error.retryable,
      };
    }

    return {
      success: false,
      code: "model_error",
      message: "The Brain model request failed.",
      retryable: true,
    };
  }
}
