import type {
  BrainTaskGraph,
  BrainTaskStep,
} from "./brain-task-graph";

import type {
  BrainCapabilityResolver,
  CapabilityResolution,
} from "./brain-capability-resolver";

import {
  validateCapabilityResolution,
} from "./brain-capability-resolver";

import type {
  BrainAdapterRegistry,
  TrustedOperationCheckSuccess,
} from "./brain-adapter-registry";

import {
  verifyTrustedOperation,
} from "./brain-adapter-registry";

import type {
  BrainExecutionRequest,
  BrainStepExecutionResult,
} from "./brain-execution-contract";

import type {
  BrainApprovalService,
  BrainExecutionRuntime,
} from "./brain-execution-engine";

import {
  executeUniversalBrainStep,
} from "./brain-execution-engine";

import {
  evaluateUniversalPermission,
} from "./brain-universal-permission-gate";

export type BrainOrchestratorStepResult =
  | {
      stepId: string;
      status: "completed";
      result: BrainStepExecutionResult;
    }
  | {
      stepId: string;
      status:
        | "failed"
        | "needs_information"
        | "uncertain";
      result?: BrainStepExecutionResult;
      reason?: string;
      resolution?: CapabilityResolution;
      missingInformation?: string[];
    }
  | {
      stepId: string;
      status: "awaiting_approval";
      reason: string;
    }
  | {
      stepId: string;
      status: "unavailable" | "blocked";
      reason: string;
      resolution?: CapabilityResolution;
    };

export type BrainOrchestratorStatus =
  | "completed"
  | "partially_completed"
  | "awaiting_approval"
  | "blocked"
  | "failed";

export interface BrainExecutionOrchestratorInput {
  graph: BrainTaskGraph;
  authenticatedUserId: string;
  taskId: string;

  resolver: BrainCapabilityResolver;
  registry: BrainAdapterRegistry;

  approvalService: BrainApprovalService;

  getApprovalId: (
    step: BrainTaskStep,
  ) => Promise<string | undefined>;

  createId: () => string;
}

export interface BrainExecutionOrchestratorResult {
  status: BrainOrchestratorStatus;
  taskId: string;
  originalGoal: string;

  stepResults: BrainOrchestratorStepResult[];

  completedStepIds: string[];

  /**
   * Steps that can continue after missing information,
   * approval, adapter availability or outcome reconciliation.
   * Failed and dependency-blocked steps are not included.
   */
  pendingStepIds: string[];
}

/**
 * Creates a stable topological execution order.
 * A dependency must be completed before its dependent step.
 */
function topologicalOrder(
  graph: BrainTaskGraph,
): BrainTaskStep[] {
  const remaining = new Map(
    graph.steps.map((step) => [step.id, step]),
  );

  const completed = new Set<string>();
  const ordered: BrainTaskStep[] = [];

  while (remaining.size > 0) {
    const ready = graph.steps.filter(
      (step) =>
        remaining.has(step.id) &&
        step.dependsOn.every((dependency) =>
          completed.has(dependency),
        ),
    );

    if (ready.length === 0) {
      throw new Error(
        "Task graph contains unresolved dependencies or a cycle.",
      );
    }

    for (const step of ready) {
      ordered.push(step);
      completed.add(step.id);
      remaining.delete(step.id);
    }
  }

  return ordered;
}

/**
 * Only trusted adapters implementing both execution
 * and independent verification can execute.
 */
function isRuntimeAdapter(
  value: unknown,
): value is BrainExecutionRuntime {
  if (
    typeof value !== "object" ||
    value === null
  ) {
    return false;
  }

  const adapter = value as Record<string, unknown>;

  return (
    typeof adapter.execute === "function" &&
    typeof adapter.verify === "function"
  );
}

/**
 * Creates and validates execution identifiers.
 * These IDs are currently invocation-scoped.
 * Durable idempotency must be added through persisted
 * execution records before production side effects.
 */
function createExecutionIdentifiers(
  createId: () => string,
): {
  executionId: string;
  idempotencyKey: string;
} {
  const executionId = createId();
  const idempotencyKey = createId();

  if (
    typeof executionId !== "string" ||
    typeof idempotencyKey !== "string" ||
    !executionId.trim() ||
    !idempotencyKey.trim() ||
    executionId === idempotencyKey
  ) {
    throw new Error(
      "The trusted ID provider returned invalid execution identifiers.",
    );
  }

  return {
    executionId,
    idempotencyKey,
  };
}

/**
 * Universal execution orchestrator.
 *
 * No app-specific actions are hardcoded here.
 * All operations must be discovered through trusted,
 * registered adapters and pass permission checks.
 *
 * Supports:
 * - single-step execution;
 * - dependency-ordered multi-step execution;
 * - capability discovery;
 * - explicit approval handling;
 * - independent verification;
 * - partial completion and blocked dependencies.
 *
 * Persistence and durable idempotency are handled
 * by a later execution-storage integration.
 */
export async function executeUniversalBrainGraph(
  input: BrainExecutionOrchestratorInput,
): Promise<BrainExecutionOrchestratorResult> {
  const {
    graph,
    authenticatedUserId,
    taskId,
    resolver,
    registry,
    approvalService,
    getApprovalId,
    createId,
  } = input;

  if (
    typeof authenticatedUserId !== "string" ||
    !authenticatedUserId.trim() ||
    typeof taskId !== "string" ||
    !taskId.trim() ||
    !graph.originalGoal.trim() ||
    graph.steps.length === 0
  ) {
    throw new Error(
      "Invalid graph execution context.",
    );
  }

  const orderedSteps = topologicalOrder(graph);

  const results: BrainOrchestratorStepResult[] = [];

  const completedStepIds = new Set<string>();

  /**
   * Contains steps that did not complete.
   * Their dependent steps cannot execute.
   */
  const unsuccessfulStepIds = new Set<string>();

  for (const step of orderedSteps) {
    // 1. Check dependencies.
    const failedDependency = step.dependsOn.find(
      (dependency) =>
        unsuccessfulStepIds.has(dependency),
    );

    if (failedDependency) {
      unsuccessfulStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "blocked",
        reason:
          `Dependency "${failedDependency}" did not complete successfully.`,
      });

      continue;
    }

    // 2. Resolve an available trusted capability.
    let resolution: CapabilityResolution;

    try {
      resolution = await resolver.resolve({ step });
    } catch {
      unsuccessfulStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "unavailable",
        reason:
          "Capability resolution failed unexpectedly.",
      });

      continue;
    }

    // 3. Validate the resolver response.
    if (
      !validateCapabilityResolution(
        resolution,
        step.id,
      )
    ) {
      unsuccessfulStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "unavailable",
        reason:
          "The capability resolver returned an invalid response.",
      });

      continue;
    }

    if (resolution.status === "unavailable") {
      unsuccessfulStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "unavailable",
        reason: resolution.reason,
        resolution,
      });

      continue;
    }

    if (resolution.status === "needs_information") {
      unsuccessfulStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "needs_information",
        reason: resolution.reason,
        missingInformation:
          resolution.missingInformation,
        resolution,
      });

      continue;
    }

    // 4. Verify operation against the trusted registry.
    let trustedCheck;

    try {
      trustedCheck = await verifyTrustedOperation(
        registry,
        step,
        resolution.operation,
      );
    } catch {
      unsuccessfulStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "failed",
        reason:
          "Trusted operation verification failed unexpectedly.",
      });

      continue;
    }

    if (!trustedCheck.valid) {
      unsuccessfulStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status:
          trustedCheck.reason === "adapter_unavailable"
            ? "unavailable"
            : "failed",
        reason:
          `Trusted operation check failed: ${trustedCheck.reason}.`,
      });

      continue;
    }

    // 5. Confirm that the adapter supports execution
    // and independent verification.
    if (!isRuntimeAdapter(trustedCheck.adapter)) {
      unsuccessfulStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "unavailable",
        reason:
          "The registered adapter does not provide execution and verification.",
      });

      continue;
    }

    const runtimeAdapter = trustedCheck.adapter;

    // 6. Evaluate permission using trusted metadata.
    let permission;

    try {
      permission = evaluateUniversalPermission({
        userId: authenticatedUserId,
        originalGoal: graph.originalGoal,
        step,
        operation: trustedCheck.operation,
        validatedInput: trustedCheck.validatedInput,
      });
    } catch {
      unsuccessfulStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "failed",
        reason:
          "Permission evaluation failed unexpectedly.",
      });

      continue;
    }

    if (permission.status === "denied") {
      unsuccessfulStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "failed",
        reason: permission.reason,
      });

      continue;
    }

    // 7. Retrieve approval only when the permission
    // gate explicitly requires it.
    let approvalId: string | undefined;

    if (permission.status === "approval_required") {
      try {
        approvalId = await getApprovalId(step);
      } catch {
        unsuccessfulStepIds.add(step.id);

        results.push({
          stepId: step.id,
          status: "failed",
          reason:
            "Approval status could not be retrieved securely.",
        });

        continue;
      }

      // Do not call the execution engine without approval.
      if (
        typeof approvalId !== "string" ||
        !approvalId.trim()
      ) {
        unsuccessfulStepIds.add(step.id);

        results.push({
          stepId: step.id,
          status: "awaiting_approval",
          reason: permission.reason,
        });

        continue;
      }
    }

    // 8. Create execution identifiers.
    let identifiers: {
      executionId: string;
      idempotencyKey: string;
    };

    try {
      identifiers = createExecutionIdentifiers(createId);
    } catch {
      unsuccessfulStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "failed",
        reason:
          "Could not create valid execution identifiers.",
      });

      continue;
    }

    // 9. Build the trusted execution request.
    const request: BrainExecutionRequest = {
      executionId: identifiers.executionId,
      idempotencyKey: identifiers.idempotencyKey,
      userId: authenticatedUserId,
      taskId,
      originalGoal: graph.originalGoal,
      step,
      operation: trustedCheck.operation,
      validatedInput: trustedCheck.validatedInput,
    };

    // 10. Execute through the shared execution engine.
    let result: BrainStepExecutionResult;

    try {
      result = await executeUniversalBrainStep({
        request,
        trustedCheck:
          trustedCheck as TrustedOperationCheckSuccess,
        authenticatedUserId,
        approvalId,
        approvalService,
        adapter: runtimeAdapter,
      });
    } catch {
      unsuccessfulStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "uncertain",
        reason:
          "Execution outcome is unknown. Verify target state before retrying.",
      });

      continue;
    }

    // 11. Record independently verified completion.
    if (result.status === "completed") {
      completedStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "completed",
        result,
      });

      continue;
    }

    // 12. Record all non-completed execution outcomes.
    unsuccessfulStepIds.add(step.id);

    results.push({
      stepId: step.id,
      status: result.status,
      result,
      reason:
        result.status === "failed"
          ? result.reason
          : result.status === "uncertain"
            ? result.reason
            : undefined,
    });
  }

  // 13. Only actionable or recoverable steps are pending.
  const pendingStatuses = new Set([
    "awaiting_approval",
    "needs_information",
    "unavailable",
    "uncertain",
  ]);

  const pendingStepIds = results
    .filter((item) =>
      pendingStatuses.has(item.status),
    )
    .map((item) => item.stepId);

  const allCompleted =
    completedStepIds.size === graph.steps.length;

  const anyCompleted =
    completedStepIds.size > 0;

  const hasApprovalWaiting = results.some(
    (item) => item.status === "awaiting_approval",
  );

  const hasBlockedOrUnavailable = results.some(
    (item) =>
      item.status === "blocked" ||
      item.status === "unavailable",
  );

  // 14. Calculate the overall task status.
  let overallStatus: BrainOrchestratorStatus;

  if (allCompleted) {
    overallStatus = "completed";
  } else if (hasApprovalWaiting) {
    overallStatus = "awaiting_approval";
  } else if (anyCompleted) {
    overallStatus = "partially_completed";
  } else if (hasBlockedOrUnavailable) {
    overallStatus = "blocked";
  } else {
    overallStatus = "failed";
  }

  return {
    status: overallStatus,
    taskId,
    originalGoal: graph.originalGoal,
    stepResults: results,
    completedStepIds:
      Array.from(completedStepIds),
    pendingStepIds,
  };
  }
