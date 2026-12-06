import type {
  BrainTaskStep,
} from "./brain-task-graph";

/**
 * Execution modes supported by the architecture.
 * These are adapter categories, not registered capabilities.
 */
export type ExecutionMode =
  | "api"
  | "browser"
  | "android"
  | "local";

/**
 * Trusted metadata supplied by the application,
 * never directly by the language model.
 */
export interface TrustedOperation {
  adapterId: string;
  operationId: string;
  mode: ExecutionMode;

  /**
   * Trusted application-side permission classification.
   */
  permissionLevel:
    | "read"
    | "write"
    | "external_action"
    | "sensitive";

  /**
   * Whether the adapter can independently verify
   * the result of this operation.
   */
  supportsVerification: boolean;
}

/**
 * A successfully resolved task.
 *
 * The operation and adapter identity must come
 * from trusted application configuration.
 */
export interface ResolvedCapability {
  status: "resolved";
  stepId: string;
  operation: TrustedOperation;

  /**
   * Normalized input produced by a trusted resolver.
   * Never pass raw model parameters directly to an adapter.
   */
  validatedInput: Record<string, unknown>;

  /**
   * Other compatible execution options, if available.
   */
  alternatives: TrustedOperation[];
}

/**
 * Task understood, but no compatible execution
 * method is currently available.
 */
export interface UnavailableCapability {
  status: "unavailable";
  stepId: string;
  reason: string;
  suggestedNextStep?: string;
}

/**
 * More information is required before a trusted
 * operation can be resolved.
 */
export interface CapabilityNeedsInformation {
  status: "needs_information";
  stepId: string;
  missingInformation: string[];
  reason: string;
}

export type CapabilityResolution =
  | ResolvedCapability
  | UnavailableCapability
  | CapabilityNeedsInformation;

/**
 * Resolver input.
 *
 * The original generic task step is preserved.
 * Resolution must not rewrite the user's goal.
 */
export interface CapabilityResolverInput {
  step: BrainTaskStep;
}

/**
 * Provider-independent resolver interface.
 *
 * Implementations may inspect available API,
 * browser, Android or local adapters.
 *
 * This interface itself does not execute anything.
 */
export interface BrainCapabilityResolver {
  readonly id: string;

  resolve(
    input: CapabilityResolverInput,
  ): Promise<CapabilityResolution>;
}

/**
 * Basic structural validation for resolver results.
 *
 * This does not grant permission or prove that
 * an adapter is safe. Trusted application checks
 * must still validate the returned operation.
 */
export function validateCapabilityResolution(
  value: unknown,
  expectedStepId: string,
): boolean {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) {
    return false;
  }

  const result = value as Record<string, unknown>;

  if (result.stepId !== expectedStepId) {
    return false;
  }

  if (result.status === "unavailable") {
    return (
      typeof result.reason === "string" &&
      result.reason.trim().length > 0
    );
  }

  if (result.status === "needs_information") {
    return (
      typeof result.reason === "string" &&
      result.reason.trim().length > 0 &&
      Array.isArray(result.missingInformation) &&
      result.missingInformation.length > 0 &&
      result.missingInformation.every(
        (item) =>
          typeof item === "string" &&
          item.trim().length > 0,
      )
    );
  }

  if (result.status === "resolved") {
    const operation = result.operation;

    if (
      typeof operation !== "object" ||
      operation === null ||
      Array.isArray(operation)
    ) {
      return false;
    }

    const trustedOperation =
      operation as Record<string, unknown>;

    return (
      typeof trustedOperation.adapterId === "string" &&
      trustedOperation.adapterId.trim().length > 0 &&
      typeof trustedOperation.operationId === "string" &&
      trustedOperation.operationId.trim().length > 0 &&
      ["api", "browser", "android", "local"].includes(
        String(trustedOperation.mode),
      ) &&
      ["read", "write", "external_action", "sensitive"].includes(
        String(trustedOperation.permissionLevel),
      ) &&
      typeof trustedOperation.supportsVerification === "boolean" &&
      typeof result.validatedInput === "object" &&
      result.validatedInput !== null &&
      !Array.isArray(result.validatedInput) &&
      Array.isArray(result.alternatives)
    );
  }

  return false;
}
