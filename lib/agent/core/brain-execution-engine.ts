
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
  TrustedOperation,
} from "./brain-capability-resolver";

import type {
  ApprovalContext,
} from "./brain-universal-permission-gate";

import {
  evaluateUniversalPermission,
} from "./brain-universal-permission-gate";

/**
 * The approval backend must:
 * - authenticate the current user;
 * - match the complete approval context;
 * - atomically consume a single-use approval.
 *
 * Never trust a boolean supplied by the model or client.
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
 * Runtime methods are implemented only by trusted,
 * application-controlled adapters.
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

function isRecord(
  value: unknown,
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function nonEmptyString(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0
  );
}

/**
 * Produces deterministic JSON for comparing normalized
 * adapter input. Object key order is ignored; array order
 * is preserved. Non-JSON values are rejected.
 */
function normalizeJsonValue(
  value: unknown,
  seen: Set<object>,
): unknown {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return value;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("Non-finite number");
    }

    return value;
  }

  if (typeof value !== "object") {
    throw new Error("Unsupported JSON value");
  }

  if (seen.has(value)) {
    throw new Error("Circular input");
  }

  seen.add(value);

  try {
    if (Array.isArray(value)) {
      return value.map((item) =>
        normalizeJsonValue(item, seen),
      );
    }

    const prototype = Object.getPrototypeOf(value);

    if (
      prototype !== Object.prototype &&
      prototype !== null
    ) {
      throw new Error("Non-plain object");
    }

    const source = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};

    for (const key of Object.keys(source).sort()) {
      result[key] = normalizeJsonValue(
        source[key],
        seen,
      );
    }

    return result;
  } finally {
    seen.delete(value);
  }
}

function canonicalJson(
  value: unknown,
): string | null {
  try {
    return JSON.stringify(
      normalizeJsonValue(value, new Set<object>()),
    );
  } catch {
    return null;
  }
}

function sameJson(
  left: unknown,
  right: unknown,
): boolean {
  const leftJson = canonicalJson(left);
  const rightJson = canonicalJson(right);

  return (
    leftJson !== null &&
    rightJson !== null &&
    leftJson === rightJson
  );
}

function sameOperation(
  left: TrustedOperation,
  right: TrustedOperation,
): boolean {
  return (
    left.adapterId === right.adapterId &&
    left.operationId === right.operationId &&
    left.mode === right.mode &&
    left.permissionLevel === right.permissionLevel &&
    left.supportsVerification === right.supportsVerification
  );
}

function validRequest(
  request: BrainExecutionRequest,
): boolean {
  return (
    isRecord(request) &&
    nonEmptyString(request.executionId) &&
    nonEmptyString(request.idempotencyKey) &&
    nonEmptyString(request.userId) &&
    nonEmptyString(request.taskId) &&
    nonEmptyString(request.originalGoal) &&
    isRecord(request.step) &&
    nonEmptyString(request.step.id) &&
    nonEmptyString(request.step.goal) &&
    nonEmptyString(request.step.expectedOutcome) &&
    Array.isArray(request.step.completionCriteria) &&
    request.step.completionCriteria.every(nonEmptyString) &&
    isRecord(request.step.parameters) &&
    isRecord(request.operation) &&
    nonEmptyString(request.operation.adapterId) &&
    nonEmptyString(request.operation.operationId) &&
    nonEmptyString(request.operation.mode) &&
    isRecord(request.validatedInput)
  );
}

function validOutcome(
  value: unknown,
): value is BrainExecutionOutcome {
  if (
    !isRecord(value) ||
    !nonEmptyString(value.adapterId) ||
    !nonEmptyString(value.operationId)
  ) {
    return false;
  }

  if (value.status === "succeeded") {
    return (
      (value.externalReference === undefined ||
        typeof value.externalReference === "string") &&
      (value.output === undefined ||
        isRecord(value.output))
    );
  }

  if (value.status === "failed") {
    return (
      nonEmptyString(value.errorCode) &&
      nonEmptyString(value.message) &&
      typeof value.retryable === "boolean"
    );
  }

  if (value.status === "needs_information") {
    return (
      Array.isArray(value.missingInformation) &&
      value.missingInformation.length > 0 &&
      value.missingInformation.every(nonEmptyString)
    );
  }

  if (value.status === "uncertain") {
    return nonEmptyString(value.message);
  }

  return false;
}

function validVerification(
  value: unknown,
): value is BrainVerificationResult {
  if (!isRecord(value)) {
    return false;
  }

  if (value.status === "verified") {
    return (
      nonEmptyString(value.verifiedAt) &&
      Number.isFinite(Date.parse(value.verifiedAt)) &&
      Array.isArray(value.evidence) &&
      value.evidence.length > 0 &&
      value.evidence.every(nonEmptyString)
    );
  }

  if (value.status === "not_verified") {
    return (
      nonEmptyString(value.reason) &&
      typeof value.retryable === "boolean"
    );
  }

  if (
    value.status === "verification_unavailable" ||
    value.status === "conflict"
  ) {
    return nonEmptyString(value.reason);
  }

  return false;
}

function failed(
  adapterId: string,
  operationId: string,
  errorCode: string,
  message: string,
): BrainStepExecutionResult {
  return {
    status: "failed",
    execution: {
      status: "failed",
      adapterId,
      operationId,
      errorCode,
      message,
      retryable: false,
    },
    reason: message,
  };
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
 * This function:
 * - checks authenticated user ownership;
 * - re-discovers the trusted operation;
 * - re-validates and compares normalized input;
 * - enforces the permission gate;
 * - consumes required approval;
 * - checks adapter availability;
 * - validates the execution outcome;
 * - requires independent verification.
 *
 * It does not resolve capabilities, create approvals,
 * or provide persistent idempotency by itself.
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

  const adapterId = nonEmptyString(request?.operation?.adapterId)
    ? request.operation.adapterId
    : "unknown";

  const operationId = nonEmptyString(request?.operation?.operationId)
    ? request.operation.operationId
    : "unknown";

  // 1. Validate request structure.
  if (!validRequest(request)) {
    return failed(
      adapterId,
      operationId,
      "INVALID_EXECUTION_REQUEST",
      "Execution request is incomplete or contains invalid data.",
    );
  }

  if (!nonEmptyString(authenticatedUserId)) {
    return failed(
      adapterId,
      operationId,
      "AUTHENTICATION_REQUIRED",
      "A verified authenticated user is required.",
    );
  }

  // 2. Verify task ownership.
  if (request.userId !== authenticatedUserId) {
    return failed(
      adapterId,
      operationId,
      "USER_MISMATCH",
      "Authenticated user does not match the task owner.",
    );
  }

  // 3. Verify the trusted adapter identity.
  if (
    !trustedCheck ||
    trustedCheck.valid !== true ||
    trustedCheck.adapter.id !== adapter.id ||
    trustedCheck.adapter.mode !== adapter.mode ||
    adapter.id !== request.operation.adapterId ||
    adapter.mode !== request.operation.mode ||
    !sameOperation(
      trustedCheck.operation,
      request.operation,
    )
  ) {
    return failed(
      adapterId,
      operationId,
      "TRUST_CHECK_FAILED",
      "The requested operation does not match trusted adapter metadata.",
    );
  }

  // 4. Re-discover the operation from the trusted adapter.
  let registeredOperations: TrustedOperation[];

  try {
    registeredOperations = await adapter.discoverOperations(
      request.step,
    );
  } catch {
    return failed(
      adapterId,
      operationId,
      "OPERATION_DISCOVERY_FAILED",
      "The trusted adapter could not confirm the requested operation.",
    );
  }

  const registeredOperation = registeredOperations.find(
    (operation) =>
      operation.adapterId === adapter.id &&
      operation.operationId === request.operation.operationId,
  );

  if (
    !registeredOperation ||
    !sameOperation(registeredOperation, trustedCheck.operation)
  ) {
    return failed(
      adapterId,
      operationId,
      "OPERATION_NOT_REGISTERED",
      "The operation is no longer registered with the trusted adapter.",
    );
  }

  // 5. Re-validate and normalize the task input.
  let inputValidation;

  try {
    inputValidation = await adapter.validateAndNormalizeInput(
      request.step,
      request.step.parameters,
    );
  } catch {
    return failed(
      adapterId,
      operationId,
      "INPUT_VALIDATION_FAILED",
      "The adapter could not validate the task input.",
    );
  }

  if (
    !inputValidation.valid ||
    !sameJson(inputValidation.data, trustedCheck.validatedInput) ||
    !sameJson(request.validatedInput, trustedCheck.validatedInput)
  ) {
    return failed(
      adapterId,
      operationId,
      "INPUT_MISMATCH",
      "Execution input does not match the trusted normalized input.",
    );
  }

  // 6. Evaluate permissions using trusted metadata only.
  let permission;

  try {
    permission = evaluateUniversalPermission({
      userId: authenticatedUserId,
      originalGoal: request.originalGoal,
      step: request.step,
      operation: trustedCheck.operation,
      validatedInput: trustedCheck.validatedInput,
    });
  } catch {
    return failed(
      adapterId,
      operationId,
      "PERMISSION_CHECK_FAILED",
      "The permission gate could not evaluate this action.",
    );
  }

  if (permission.status === "denied") {
    return failed(
      adapterId,
      operationId,
      "PERMISSION_DENIED",
      permission.reason,
    );
  }

  // 7. Consume explicit approval for non-read actions.
  if (permission.status === "approval_required") {
    if (!nonEmptyString(approvalId)) {
      return {
        status: "uncertain",
        execution: {
          status: "uncertain",
          adapterId,
          operationId,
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
      return failed(
        adapterId,
        operationId,
        "APPROVAL_CHECK_FAILED",
        "No action was executed because approval could not be securely confirmed.",
      );
    }

    if (
      !approval ||
      approval.approved !== true
    ) {
      const reason =
        approval && "reason" in approval &&
        nonEmptyString(approval.reason)
          ? approval.reason
          : "Approval was not valid for this action.";

      return failed(
        adapterId,
        operationId,
        "APPROVAL_NOT_VALID",
        reason,
      );
    }
  }

  // 8. Check availability immediately before execution.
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
        adapterId,
        operationId,
        errorCode: "ADAPTER_UNAVAILABLE",
        message: "The trusted execution adapter is unavailable.",
        retryable: true,
      },
      reason: "The selected execution adapter is unavailable.",
    };
  }

  // 9. Execute through the trusted adapter.
  let outcome: unknown;

  try {
    outcome = await adapter.execute(request);
  } catch {
    // A thrown error does not prove that no external action occurred.
    // Do not automatically retry an unknown outcome.
    const unknownOutcome: BrainExecutionOutcome = {
      status: "uncertain",
      adapterId,
      operationId,
      message:
        "Execution outcome is unknown. Check the target state before retrying.",
    };

    return uncertain(
      unknownOutcome,
      {
        status: "verification_unavailable",
        reason:
          "The adapter threw an error before a reliable result could be confirmed.",
      },
      "Execution may have started, but its outcome is unknown.",
    );
  }

  // 10. Validate the adapter's runtime result.
  if (!validOutcome(outcome)) {
    const invalidOutcome: BrainExecutionOutcome = {
      status: "uncertain",
      adapterId,
      operationId,
      message: "The adapter returned an invalid execution result.",
    };

    return uncertain(
      invalidOutcome,
      {
        status: "conflict",
        reason: "The adapter result failed runtime validation.",
      },
      "The execution result cannot be trusted.",
    );
  }

  if (
    outcome.adapterId !== adapter.id ||
    outcome.operationId !== request.operation.operationId
  ) {
    return uncertain(
      outcome,
      {
        status: "conflict",
        reason:
          "Execution result identity does not match the requested operation.",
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
        reason:
          "Execution outcome is uncertain. Reconcile target state before retrying.",
      },
      outcome.message,
    );
  }

  // 11. Independently verify successful execution.
  let verification: unknown;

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

  if (!validVerification(verification)) {
    return uncertain(
      outcome,
      {
        status: "verification_unavailable",
        reason: "The verifier returned an invalid result.",
      },
      "Execution was reported as successful but verification was invalid.",
    );
  }

  if (verification.status !== "verified") {
    return uncertain(
      outcome,
      verification,
      "The action was not independently verified. Do not assume it completed.",
    );
  }

  // 12. Only independently verified actions are completed.
  return {
    status: "completed",
    execution: outcome,
    verification,
  };
      }
