import type {
  BrainTaskStep,
} from "./brain-task-graph";

import type {
  TrustedOperation,
} from "./brain-capability-resolver";

export type UniversalPermissionDecision =
  | {
      status: "allowed";
      allowed: true;
      requiresApproval: false;
      reason: string;
    }
  | {
      status: "approval_required";
      allowed: false;
      requiresApproval: true;
      reason: string;
      approvalContext: ApprovalContext;
    }
  | {
      status: "denied";
      allowed: false;
      requiresApproval: false;
      reason: string;
    };

export interface ApprovalContext {
  userId: string;
  originalGoal: string;
  stepId: string;
  stepGoal: string;
  adapterId: string;
  operationId: string;
  mode: TrustedOperation["mode"];
  permissionLevel: TrustedOperation["permissionLevel"];
  validatedInput: Record<string, unknown>;
}

/**
 * Only trusted application metadata is accepted here.
 * Model-provided risk hints never grant permission.
 *
 * This gate does not execute actions and does not
 * confirm or consume approvals.
 */
export interface UniversalPermissionInput {
  userId: string;
  originalGoal: string;
  step: BrainTaskStep;
  operation: TrustedOperation;
  validatedInput: Record<string, unknown>;
}

function denied(reason: string): UniversalPermissionDecision {
  return {
    status: "denied",
    allowed: false,
    requiresApproval: false,
    reason,
  };
}

export function evaluateUniversalPermission(
  input: UniversalPermissionInput,
): UniversalPermissionDecision {
  const {
    userId,
    originalGoal,
    step,
    operation,
    validatedInput,
  } = input;

  if (!userId.trim()) {
    return denied("A verified user identity is required.");
  }

  if (!originalGoal.trim() || !step.id.trim()) {
    return denied("The original goal and step identity are required.");
  }

  if (
    !operation.adapterId.trim() ||
    !operation.operationId.trim()
  ) {
    return denied("Trusted adapter and operation identities are required.");
  }

  if (
    !validatedInput ||
    typeof validatedInput !== "object" ||
    Array.isArray(validatedInput)
  ) {
    return denied("Validated adapter input is required.");
  }

  // Read-only operations may proceed without approval.
  if (operation.permissionLevel === "read") {
    return {
      status: "allowed",
      allowed: true,
      requiresApproval: false,
      reason: "Trusted read-only operation.",
    };
  }

  // Every side-effect operation must support verification.
  if (!operation.supportsVerification) {
    return denied(
      "This action cannot be independently verified.",
    );
  }

  // All writes, external actions and sensitive operations
  // require explicit approval from the authenticated user.
  const approvalContext: ApprovalContext = Object.freeze({
    userId,
    originalGoal,
    stepId: step.id,
    stepGoal: step.goal,
    adapterId: operation.adapterId,
    operationId: operation.operationId,
    mode: operation.mode,
    permissionLevel: operation.permissionLevel,
    validatedInput: Object.freeze({ ...validatedInput }),
  });

  return {
    status: "approval_required",
    allowed: false,
    requiresApproval: true,
    reason:
      "This operation can change data or affect an external service. User approval is required.",
    approvalContext,
  };
}

