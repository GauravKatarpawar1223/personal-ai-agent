
import {
  BrainModelError,
  type BrainModel,
  type BrainModelMessage,
} from "./brain-model";

import {
  validateUniversalBrainResult,
  type UniversalBrainResult,
} from "./brain-universal-contract";

import {
  buildUniversalBrainSystemInstruction,
} from "./brain-universal-prompt";

export type UniversalBrainEngineErrorCode =
  | "model_not_configured"
  | "invalid_input"
  | "model_error"
  | "invalid_json"
  | "invalid_contract";

export interface UniversalBrainEngineSuccess {
  success: true;
  result: UniversalBrainResult;
  model: {
    providerId: string;
    modelId: string;
  };
}

export interface UniversalBrainEngineFailure {
  success: false;
  code: UniversalBrainEngineErrorCode;
  message: string;
  retryable: boolean;
  validationErrors?: string[];
}

export type UniversalBrainEngineResponse =
  | UniversalBrainEngineSuccess
  | UniversalBrainEngineFailure;

export interface RunUniversalBrainInput {
  model: BrainModel;

  // Exact latest goal supplied by the user.
  goal: string;

  // Relevant conversation context.
  messages: BrainModelMessage[];
}

const MAX_MESSAGES = 50;
const MAX_MESSAGE_LENGTH = 20000;
const MAX_GOAL_LENGTH = 10000;

function validateInput(
  input: RunUniversalBrainInput,
): string[] {
  const errors: string[] = [];

  if (
    typeof input.goal !== "string" ||
    input.goal.trim().length === 0 ||
    input.goal.length > MAX_GOAL_LENGTH
  ) {
    errors.push("A valid user goal is required.");
  }

  if (
    !Array.isArray(input.messages) ||
    input.messages.length === 0
  ) {
    errors.push("At least one conversation message is required.");
    return errors;
  }

  if (input.messages.length > MAX_MESSAGES) {
    errors.push("Conversation contains too many messages.");
  }

  for (const message of input.messages) {
    if (
      !message ||
      (message.role !== "user" &&
        message.role !== "assistant") ||
      typeof message.content !== "string" ||
      message.content.trim().length === 0 ||
      message.content.length > MAX_MESSAGE_LENGTH
    ) {
      errors.push("One or more conversation messages are invalid.");
      break;
    }
  }

  return errors;
}

/**
 * Runs the new tool-independent Universal Brain.
 *
 * Responsibilities:
 * 1. Validate input.
 * 2. Build universal reasoning instructions.
 * 3. Call the injected Brain model.
 * 4. Parse the model's JSON response.
 * 5. Validate the Universal Brain contract.
 * 6. Confirm the model preserved the exact user goal.
 *
 * This engine does not execute tasks, resolve tools,
 * grant permissions or perform external actions.
 */
export async function runUniversalBrain(
  input: RunUniversalBrainInput,
): Promise<UniversalBrainEngineResponse> {
  const inputErrors = validateInput(input);

  if (inputErrors.length > 0) {
    return {
      success: false,
      code: "invalid_input",
      message: "The Universal Brain input is invalid.",
      retryable: false,
      validationErrors: inputErrors,
    };
  }

  if (!input.model.isConfigured()) {
    return {
      success: false,
      code: "model_not_configured",
      message: "The Universal Brain model is not configured.",
      retryable: false,
    };
  }

  try {
    const response = await input.model.generate({
      systemInstruction:
        buildUniversalBrainSystemInstruction(),

      messages: input.messages,

      responseFormat: "json",

      temperature: 0.1,

      maxOutputTokens: 8192,
    });

    if (
      typeof response.text !== "string" ||
      response.text.trim().length === 0
    ) {
      return {
        success: false,
        code: "invalid_json",
        message: "The model returned an empty response.",
        retryable: true,
      };
    }

    let parsed: unknown;

    try {
      parsed = JSON.parse(response.text.trim());
    } catch {
      return {
        success: false,
        code: "invalid_json",
        message: "The model returned invalid JSON.",
        retryable: true,
      };
    }

    const validation =
      validateUniversalBrainResult(parsed);

    if (!validation.valid || !validation.data) {
      return {
        success: false,
        code: "invalid_contract",
        message:
          "The model response does not match the Universal Brain contract.",
        retryable: true,
        validationErrors: validation.errors,
      };
    }

    // The model must preserve the exact goal provided
    // separately to this engine.
    if (validation.data.userGoal !== input.goal) {
      return {
        success: false,
        code: "invalid_contract",
        message:
          "The model did not preserve the exact original user goal.",
        retryable: true,
        validationErrors: [
          "userGoal does not match the supplied goal.",
        ],
      };
    }

    return {
      success: true,
      result: validation.data,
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
      message: "The Universal Brain model request failed.",
      retryable: true,
    };
  }
}
