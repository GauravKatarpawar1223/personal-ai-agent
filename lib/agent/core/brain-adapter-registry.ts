import type {
  BrainTaskStep,
} from "./brain-task-graph";

import type {
  ExecutionMode,
  TrustedOperation,
} from "./brain-capability-resolver";

/**
 * Trusted adapter interface.
 *
 * Implemented only by application-controlled adapters.
 * Model output must never create or modify an adapter.
 */
export interface BrainExecutionAdapter {
  readonly id: string;
  readonly mode: ExecutionMode;

  isAvailable(): Promise<boolean>;

  /**
   * Dynamically discover operations compatible with
   * a generic task step.
   */
  discoverOperations(
    step: BrainTaskStep,
  ): Promise<TrustedOperation[]>;

  /**
   * Validate and normalize untrusted task parameters.
   * Raw model parameters must never reach execution directly.
   */
  validateAndNormalizeInput(
    step: BrainTaskStep,
    candidateInput: unknown,
  ): Promise<AdapterInputValidation>;
}

export type AdapterInputValidation =
  | {
      valid: true;
      data: Record<string, unknown>;
    }
  | {
      valid: false;
      errors: string[];
    };

/**
 * Registry is controlled by the application.
 * It contains adapters, not model-generated tools.
 */
export interface BrainAdapterRegistry {
  getAdapter(
    adapterId: string,
  ): BrainExecutionAdapter | undefined;

  listAdapters(): BrainExecutionAdapter[];
}

export interface TrustedOperationCheckSuccess {
  valid: true;
  adapter: BrainExecutionAdapter;
  operation: TrustedOperation;
  validatedInput: Record<string, unknown>;
}

export interface TrustedOperationCheckFailure {
  valid: false;
  reason:
    | "adapter_not_registered"
    | "adapter_unavailable"
    | "adapter_identity_mismatch"
    | "operation_not_registered"
    | "operation_metadata_mismatch"
    | "invalid_input";
  errors: string[];
}

export type TrustedOperationCheck =
  | TrustedOperationCheckSuccess
  | TrustedOperationCheckFailure;

function sameOperation(
  registered: TrustedOperation,
  candidate: TrustedOperation,
): boolean {
  return (
    registered.adapterId === candidate.adapterId &&
    registered.operationId === candidate.operationId &&
    registered.mode === candidate.mode &&
    registered.permissionLevel === candidate.permissionLevel &&
    registered.supportsVerification ===
      candidate.supportsVerification
  );
}

/**
 * Verifies a proposed operation against trusted
 * application-registered adapter metadata.
 *
 * This function does not execute the operation
 * and does not grant user permission.
 */
export async function verifyTrustedOperation(
  registry: BrainAdapterRegistry,
  step: BrainTaskStep,
  proposedOperation: TrustedOperation,
): Promise<TrustedOperationCheck> {
  const adapter = registry.getAdapter(
    proposedOperation.adapterId,
  );

  if (!adapter) {
    return {
      valid: false,
      reason: "adapter_not_registered",
      errors: ["The requested adapter is not registered."],
    };
  }

  if (adapter.id !== proposedOperation.adapterId) {
    return {
      valid: false,
      reason: "adapter_identity_mismatch",
      errors: ["Adapter identity does not match its registry entry."],
    };
  }

  if (adapter.mode !== proposedOperation.mode) {
    return {
      valid: false,
      reason: "operation_metadata_mismatch",
      errors: ["Execution mode does not match trusted adapter metadata."],
    };
  }

  let available: boolean;

  try {
    available = await adapter.isAvailable();
  } catch {
    available = false;
  }

  if (!available) {
    return {
      valid: false,
      reason: "adapter_unavailable",
      errors: ["The selected adapter is currently unavailable."],
    };
  }

  let registeredOperations: TrustedOperation[];

  try {
    registeredOperations =
      await adapter.discoverOperations(step);
  } catch {
    return {
      valid: false,
      reason: "operation_not_registered",
      errors: ["Could not discover trusted adapter operations."],
    };
  }

  const registeredOperation = registeredOperations.find(
    (operation) =>
      operation.adapterId === adapter.id &&
      operation.operationId === proposedOperation.operationId,
  );

  if (!registeredOperation) {
    return {
      valid: false,
      reason: "operation_not_registered",
      errors: ["The requested operation is not registered."],
    };
  }

  if (!sameOperation(registeredOperation, proposedOperation)) {
    return {
      valid: false,
      reason: "operation_metadata_mismatch",
      errors: ["Proposed operation metadata differs from trusted metadata."],
    };
  }

  let inputValidation: AdapterInputValidation;

  try {
    inputValidation = await adapter.validateAndNormalizeInput(
      step,
      step.parameters,
    );
  } catch {
    return {
      valid: false,
      reason: "invalid_input",
      errors: ["Adapter input validation failed."],
    };
  }

  if (!inputValidation.valid) {
    return {
      valid: false,
      reason: "invalid_input",
      errors: inputValidation.errors,
    };
  }

  return {
    valid: true,
    adapter,
    operation: registeredOperation,
    validatedInput: inputValidation.data,
  };
      }
