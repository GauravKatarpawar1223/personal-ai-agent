
import type {
  BrainTaskGraph,
  BrainTaskStep,
} from "./brain-task-graph";

import type {
  BrainCapabilityResolver,
  CapabilityResolution,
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
      result: BrainStepExecutionResult;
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
  pendingStepIds: string[];
}

/**
 * Creates a stable topological execution order.
 * Dependencies must complete before dependent steps.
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
 * Only adapters implementing both execution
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
 * Universal execution orchestrator.
 *
 * No app-specific actions are hardcoded here.
 * All actions must be discovered through trusted
 * registered adapters.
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
    !authenticatedUserId.trim() ||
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
  const failedStepIds = new Set<string>();

  for (const step of orderedSteps) {
    // Check whether a dependency failed.
    const failedDependency = step.dependsOn.find(
      (dependency) =>
        failedStepIds.has(dependency),
    );

    if (failedDependency) {
      failedStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "blocked",
        reason:
          `Dependency "${failedDependency}" did not complete successfully.`,
      });

      continue;
    }

    // 1. Resolve the capability.
    let resolution: CapabilityResolution;

    try {
      resolution = await resolver.resolve({ step });
    } catch {
      failedStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "unavailable",
        reason:
          "Capability resolution failed unexpectedly.",
      });

      continue;
    }

    if (resolution.status !== "resolved") {
      failedStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: resolution.status,
        reason: resolution.reason,
        resolution,
      });

      continue;
    }

    // 2. Verify operation against trusted registry.
    let trustedCheck;

    try {
      trustedCheck = await verifyTrustedOperation(
        registry,
        step,
        resolution.operation,
      );
    } catch {
      failedStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "failed",
        reason:
          "Trusted operation verification failed.",
      });

      continue;
    }

    if (!trustedCheck.valid) {
      failedStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "failed",
        reason:
          `Trusted operation check failed: ${trustedCheck.reason}.`,
      });

      continue;
    }

    // 3. Confirm that the adapter supports execution
    // and independent verification.
    if (!isRuntimeAdapter(trustedCheck.adapter)) {
      failedStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "unavailable",
        reason:
          "The registered adapter does not provide execution and verification.",
      });

      continue;
    }

    // 4. Retrieve explicit approval if required.
    let approvalId: string | undefined;

    try {
      approvalId = await getApprovalId(step);
    } catch {
      failedStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "failed",
        reason:
          "Approval status could not be retrieved securely.",
      });

      continue;
    }

    // 5. Generate trusted execution identifiers.
    const executionId = createId();
    const idempotencyKey = createId();

    if (
      !executionId.trim() ||
      !idempotencyKey.trim() ||
      executionId === idempotencyKey
    ) {
      failedStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "failed",
        reason:
          "The trusted ID provider returned invalid identifiers.",
      });

      continue;
    }

    // 6. Build trusted execution request.
    const request: BrainExecutionRequest = {
      executionId,
      idempotencyKey,
      userId: authenticatedUserId,
      taskId,
      originalGoal: graph.originalGoal,
      step,
      operation: trustedCheck.operation,
      validatedInput: trustedCheck.validatedInput,
    };

    // 7. Execute through the shared execution engine.
    let result: BrainStepExecutionResult;

    try {
      result = await executeUniversalBrainStep({
        request,
        trustedCheck:
          trustedCheck as TrustedOperationCheckSuccess,
        authenticatedUserId,
        approvalId,
        approvalService,
        adapter: trustedCheck.adapter,
      });
    } catch {
      failedStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "uncertain",
        reason:
          "Execution outcome is unknown. Verify target state before retrying.",
        result: {
          status: "uncertain",
          execution: {
            status: "uncertain",
            adapterId: trustedCheck.operation.adapterId,
            operationId: trustedCheck.operation.operationId,
            message:
              "The execution engine returned an unexpected error.",
          },
          verification: {
            status: "verification_unavailable",
            reason:
              "Independent verification could not be completed.",
          },
          reason:
            "Execution outcome is unknown.",
        },
      });

      continue;
    }

    // 8. Record verified completion.
    if (result.status === "completed") {
      completedStepIds.add(step.id);

      results.push({
        stepId: step.id,
        status: "completed",
        result,
      });

      continue;
    }

    // 9. Record non-completed execution.
    failedStepIds.add(step.id);

    results.push({
      stepId: step.id,
      status: result.status,
      result,
    });
  }

  const pendingStepIds = graph.steps
    .filter(
      (step) => !completedStepIds.has(step.id),
    )
    .map((step) => step.id);

  const allCompleted =
    completedStepIds.size === graph.steps.length;

  const anyCompleted =
    completedStepIds.size > 0;

  return {
    status: allCompleted
      ? "completed"
      : anyCompleted
        ? "partially_completed"
        : "failed",

    taskId,
    originalGoal: graph.originalGoal,

    stepResults: results,

    completedStepIds:
      Array.from(completedStepIds),

    pendingStepIds,
  };
        }
