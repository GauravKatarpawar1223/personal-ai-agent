
/**
 * Universal Brain Model Interface
 *
 * This interface allows the Agent Brain to communicate
 * with different reasoning models without depending
 * on one specific AI provider.
 *
 * This file defines the contract only.
 * It does not make API calls or execute tasks.
 */

export type BrainModelRole = "user" | "assistant";

export interface BrainModelMessage {
  role: BrainModelRole;
  content: string;
}

export interface BrainModelRequest {
  /**
   * Instructions describing how the Brain should reason.
   */
  systemInstruction: string;

  /**
   * Conversation messages required for understanding context.
   */
  messages: BrainModelMessage[];

  /**
   * The Brain expects a JSON response.
   */
  responseFormat: "json";

  /**
   * Optional generation controls.
   */
  temperature?: number;
  maxOutputTokens?: number;
}

export interface BrainModelUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface BrainModelResponse {
  /**
   * Raw model response.
   * The Brain Engine will parse and validate it.
   */
  text: string;

  /**
   * Actual model identifier returned by the adapter.
   */
  modelId: string;

  /**
   * Provider identifier.
   */
  providerId: string;

  /**
   * Optional token usage information.
   */
  usage?: BrainModelUsage;
}

export interface BrainModel {
  /**
   * Stable adapter identifier.
   */
  readonly id: string;

  /**
   * Human-readable model name.
   */
  readonly displayName: string;

  /**
   * Whether this model adapter is configured.
   */
  isConfigured(): boolean;

  /**
   * Generate a structured reasoning response.
   */
  generate(
    request: BrainModelRequest,
  ): Promise<BrainModelResponse>;
}

/**
 * Safe error type for Brain model failures.
 */
export class BrainModelError extends Error {
  readonly status: number;
  readonly retryable: boolean;

  constructor(
    message: string,
    status = 502,
    retryable = false,
  ) {
    super(message);

    this.name = "BrainModelError";
    this.status = status;
    this.retryable = retryable;
  }
}
