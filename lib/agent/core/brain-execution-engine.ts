import type {
  BrainExecutionRequest,
  BrainExecutionOutcome,
  BrainVerificationRequest,
  BrainVerificationResult,
  BrainStepExecutionResult,
} from "./brain-execution-contract";

import type {
  BrainExecutionAdapter,
  TrustedOperationCheckSuccess,
} from "./brain-adapter-registry";

import type {
  ApprovalContext,
} from "./brain-universal-permission-gate";

import {
  evaluateUniversalPermission,
} from "./brain-universal-permission-gate";

/**
 * The approval backend must authenticate the current user,
 * match the complete approval context, and atomically consume
 * a single-use approval. Never implement this with a boolean
 * supplied by the model or client.
 */
export interface BrainApprovalService {
  consumeApproval(input: {
    authenticatedUserId: string;
    context: ApprovalContext;
    approvalId: string;
  }): Promise<
    | { approved: true }
    | { approved: false; reason: string }
  >;
}

/**
 * Runtime methods are implemented only by trusted adapters.
 */
export interface BrainExecutionRuntime
  extends BrainExecutionAdapter {
  execute(
    request: BrainExecutionRequest,
  ): Promise<BrainExecutionOutcome>;

  verify(
    request: BrainVerificationRequest,
  ): Promise<BrainVerificationResult>;
}

export interface BrainExecutionEngineInput {
  request: BrainExecutionRequest;
  trustedCheck: TrustedOperationCheckSuccess;
  authenticatedUserId: string;
  approvalId?: string;
  approvalService: BrainApprovalService;
  adapter: BrainExecutionRuntime;
}

function uncertain(
  execution: BrainExecutionOutcome,
  verification: BrainVerificationResult,
  reason: string,
): BrainStepExecutionResult {
  return {
    status: "uncertain",
    execution,
    verification,
    reason,
  };
}

/**
 * Executes one already-resolved task step.
 *
 * This function does not resolve capabilities, create approvals,
 * or trust model-generated permission metadata.
 */
export async function executeUniversalBrainStep(
  input: BrainExecutionEngineInput,
): Promise<BrainStepExecutionResult> {
  const {
    request,
    trustedCheck,
    authenticatedUserId,
    approvalId,
    approvalService,
    adapter,
  } = input;

  if (request.userId !== authenticatedUserId) {
    return {
      status: "failed",
      execution: {
        status: "failed",
        adapterId: request.operation.adapterId,
        operationId: request.operation.operationId,
        errorCode: "USER_MISMATCH",
        message: "Authenticated user does not match the task owner.",
        retryable: false,
      },
      reason: "User identity verification failed.",
    };
  }

  if (
    !trustedCheck.valid ||
    trustedCheck.adapter.id !== adapter.id ||
    trustedCheck.operation.adapterId !== request.operation.adapterId ||
    trustedCheck.operation.operationId !== request.operation.operationId
  ) {
    return {
      status: "failed",
      execution: {
        status: "failed",
        adapterId: request.operation.adapterId,
        operationId: request.operation.operationId,
        errorCode: "TRUST_CHECK_FAILED",
        message: "Trusted adapter validation did not match the request.",
        retryable: false,
      },
      reason: "Trusted operation validation failed.",
    };
  }

  if (
    adapter.id !== request.operation.adapterId ||
    adapter.mode !== request.operation.mode
  ) {
    return {
      status: "failed",
      execution: {
        status: "failed",
        adapterId: request.operation.adapterId,
        operationId: request.operation.operationId,
        errorCode: "ADAPTER_MISMATCH",
        message: "Execution adapter identity mismatch.",
        retryable: false,
      },
      reason: "The execution adapter is not the trusted adapter.",
    };
  }

  if (
    JSON.stringify(request.validatedInput) !==
    JSON.stringify(trustedCheck.validatedInput)
  ) {
    return {
      status: "failed",
      execution: {
        status: "failed",
        adapterId: request.operation.adapterId,
        operationId: request.operation.operationId,
        errorCode: "INPUT_MISMATCH",
        message: "Validated input changed after trusted validation.",
        retryable: false,
      },
      reason: "Execution input does not match trusted normalized input.",
    };
  }

  const permission = evaluateUniversalPermission({
    userId: authenticatedUserId,
    originalGoal: request.originalGoal,
    step: request.step,
    operation: trustedCheck.operation,
    validatedInput: trustedCheck.validatedInput,
  });

  if (permission.status === "denied") {
    return {
      status: "failed",
      execution: {
        status: "failed",
        adapterId: adapter.id,
        operationId: request.operation.operationId,
        errorCode: "PERMISSION_DENIED",
        message: permission.reason,
        retryable: false,
      },
      reason: permission.reason,
    };
  }

  if (permission.status === "approval_required") {
    if (!approvalId) {
      return {
        status: "uncertain",
        execution: {
          status: "uncertain",
          adapterId: adapter.id,
          operationId: request.operation.operationId,
          message: "Waiting for explicit user approval.",
        },
        verification: {
          status: "verification_unavailable",
          reason: "Execution has not started.",
        },
        reason: "Approval is required before execution.",
      };
    }

    let approval;

    try {
      approval = await approvalService.consumeApproval({
        authenticatedUserId,
        context: permission.approvalContext,
        approvalId,
      });
    } catch {
      return {
        status: "failed",
        execution: {
          status: "failed",
          adapterId: adapter.id,
          operationId: request.operation.operationId,
          errorCode: "APPROVAL_CHECK_FAILED",
          message: "Approval could not be securely confirmed.",
          retryable: false,
        },
        reason: "No action was executed because approval could not be verified.",
      };
    }

    if (!approval.approved) {
      return {
        status: "failed",
        execution: {
          status: "failed",
          adapterId: adapter.id,
          operationId: request.operation.operationId,
          errorCode: "APPROVAL_NOT_VALID",
          message: approval.reason,
          retryable: false,
        },
        reason: "Approval was not valid for this exact action.",
      };
    }
  }

  let available = false;

  try {
    available = await adapter.isAvailable();
  } catch {
    available = false;
  }

  if (!available) {
    return {
      status: "failed",
      execution: {
        status: "failed",
        adapterId: adapter.id,
        operationId: request.operation.operationId,
        errorCode: "ADAPTER_UNAVAILABLE",
        message: "Execution adapter is unavailable.",
        retryable: true,
      },
      reason: "The selected execution adapter is unavailable.",
    };
  }

  let outcome: BrainExecutionOutcome;

  try {
    outcome = await adapter.execute(request);
  } catch {
    outcome = {
      status: "uncertain",
      adapterId: adapter.id,
      operationId: request.operation.operationId,
      message: "Execution outcome is unknown. Check target state before retrying.",
    };
  }

  if (
    outcome.adapterId !== adapter.id ||
    outcome.operationId !== request.operation.operationId
  ) {
    return uncertain(
      outcome,
      {
        status: "conflict",
        reason: "Execution result identity does not match the requested operation.",
      },
      "Execution result identity mismatch.",
    );
  }

  if (outcome.status === "failed") {
    return {
      status: "failed",
      execution: outcome,
      reason: outcome.message,
    };
  }

  if (outcome.status === "needs_information") {
    return {
      status: "needs_information",
      execution: outcome,
    };
  }

  if (outcome.status === "uncertain") {
    return uncertain(
      outcome,
      {
        status: "verification_unavailable",
        reason: "Execution outcome is uncertain. Reconcile target state before retrying.",
      },
      outcome.message,
    );
  }

  let verification: BrainVerificationResult;

  try {
    verification = await adapter.verify({
      execution: request,
      outcome,
      expectedOutcome: request.step.expectedOutcome,
      completionCriteria: request.step.completionCriteria,
    });
  } catch {
    verification = {
      status: "verification_unavailable",
      reason: "Independent verification could not be completed.",
    };
  }

  if (verification.status !== "verified") {
    return uncertain(
      outcome,
      verification,
      "The action was not independently verified. Do not assume it completed.",
    );
  }

  return {
    status: "completed",
    execution: outcome,
    verification,
  };
  }

