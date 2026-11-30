import type {
  TaskPlan,
  TaskStep,
  TaskStatus,
  ToolExecutionResult,
} from "./types";

import { checkToolPermission } from "../tools/permissions";

export interface TaskRunResult {
  taskId: string;
  status: TaskStatus;
  results: ToolExecutionResult[];
  message: string;
}

export interface OrchestratorOptions {
  executeStep: (
    step: TaskStep
  ) => Promise<ToolExecutionResult>;

  requestApproval?: (
    step: TaskStep
  ) => Promise<boolean>;
}

export async function executeTaskPlan(
  plan: TaskPlan,
  options: OrchestratorOptions
): Promise<TaskRunResult> {
  const results: ToolExecutionResult[] = [];

  if (plan.steps.length === 0) {
    return {
      taskId: plan.taskId,
      status: "needs_information",
      results,
      message: "The plan has no executable steps.",
    };
  }

  for (const step of plan.steps) {
    const permission = checkToolPermission(
      step.permissionLevel
    );

    if (permission.requiresApproval) {
      if (!options.requestApproval) {
        return {
          taskId: plan.taskId,
          status: "waiting_for_approval",
          results,
          message: `Approval required for: ${step.description}`,
        };
      }

      const approved = await options.requestApproval(step);

      if (!approved) {
        return {
          taskId: plan.taskId,
          status: "waiting_for_approval",
          results,
          message: "Execution stopped because approval was not granted.",
        };
      }
    }

    let result: ToolExecutionResult;

    try {
      result = await options.executeStep(step);
    } catch (error) {
      result = {
        toolId: step.toolId,
        status: "failed",
        message:
          error instanceof Error
            ? error.message
            : "Tool execution failed.",
      };
    }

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
  }

  return {
    taskId: plan.taskId,
    status: "completed",
    results,
    message: "All planned steps reported successful execution.",
  };
}
