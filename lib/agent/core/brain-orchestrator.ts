import type {
  TaskStatus,
  ToolExecutionResult,
} from "./types";

import type {
  BrainPlannedStep,
  BrainTaskPlan,
} from "./brain-planner";

import {
  evaluateBrainStepPermission,
} from "./brain-permission-gate";

export interface BrainTaskRunResult {
  taskId: string;
  status: TaskStatus;
  results: ToolExecutionResult[];
  message: string;
  waitingForApprovalStepId?: string;
}

export interface BrainOrchestratorOptions {
  executeStep: (
    step: BrainPlannedStep,
  ) => Promise<ToolExecutionResult>;

  requestApproval?: (
    step: BrainPlannedStep,
  ) => Promise<boolean>;
}

/**
 * Executes a Brain plan through the trusted permission gate.
 *
 * This orchestrator:
 * - Checks every step's trusted permission.
 * - Requests approval only for sensitive operations.
 * - Never executes a denied or unapproved step.
 * - Stops when an action fails or needs information.
 * - Checks dependencies before execution.
 *
 * Actual tool execution is supplied through executeStep.
 */
export async function executeBrainTaskPlan(
  plan: BrainTaskPlan,
  options: BrainOrchestratorOptions,
): Promise<BrainTaskRunResult> {
  const results: ToolExecutionResult[] = [];
  const completedActionIds = new Set<string>();

  if (plan.steps.length === 0) {
    return {
      taskId: plan.taskId,
      status: "needs_information",
      results,
      message: "The Brain plan contains no executable steps.",
    };
  }

  for (const step of plan.steps) {
    // A dependent action must not run before its dependencies.
    const dependenciesCompleted = step.dependsOn.every(
      (dependencyId) => completedActionIds.has(dependencyId),
    );

    if (!dependenciesCompleted) {
      return {
        taskId: plan.taskId,
        status: "failed",
        results,
        message: `Dependencies are not completed for: ${step.description}`,
      };
    }

    // Always evaluate permissions using trusted application policy.
    const permission = evaluateBrainStepPermission(step);

    if (permission.status === "denied") {
      return {
        taskId: plan.taskId,
        status: "failed",
        results,
        message: permission.reason,
      };
    }

    // Ask for approval only when the trusted gate requires it.
    if (permission.status === "approval_required") {
      if (!options.requestApproval) {
        return {
          taskId: plan.taskId,
          status: "waiting_for_approval",
          results,
          message: permission.reason,
          waitingForApprovalStepId: step.id,
        };
      }

      let approved = false;

      try {
        approved = await options.requestApproval(step);
      } catch {
        return {
          taskId: plan.taskId,
          status: "waiting_for_approval",
          results,
          message: "Approval could not be confirmed. No action was executed.",
          waitingForApprovalStepId: step.id,
        };
      }

      if (!approved) {
        return {
          taskId: plan.taskId,
          status: "waiting_for_approval",
          results,
          message: "Approval was not granted. Execution stopped.",
          waitingForApprovalStepId: step.id,
        };
      }
    }

    // Execute only after permission checks and any required approval.
    let executionResult: ToolExecutionResult;

    try {
      executionResult = await options.executeStep(step);
    } catch (error) {
      executionResult = {
        toolId: step.toolId,
        status: "failed",
        message:
          error instanceof Error
            ? error.message
            : "Tool execution failed.",
      };
    }

    // Keep the result associated with the trusted planned tool.
    const result: ToolExecutionResult = {
      ...executionResult,
      toolId: step.toolId,
    };

    results.push(result);

    if (result.status === "failed") {
      return {
        taskId: plan.taskId,
        status: "failed",
        results,
        message: result.message,
      };
    }

    if (result.status === "needs_information") {
      return {
        taskId: plan.taskId,
        status: "needs_information",
        results,
        message: result.message,
      };
    }

    completedActionIds.add(step.actionId);
  }

  return {
    taskId: plan.taskId,
    status: "completed",
    results,
    message: "All planned steps reported successful execution.",
  };
}
