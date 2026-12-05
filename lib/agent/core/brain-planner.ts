
import {
  validateBrainResult,
  type BrainAction,
  type BrainResult,
} from "./brain-contract";

import type {
  AgentTool,
  ExecutionMode,
  TaskStatus,
  StepStatus,
} from "./types";

import {
  getAgentTool,
} from "../tools/registry";

import {
  checkToolAvailability,
} from "../tools/availability";

export interface BrainPlannedStep {
  id: string;
  actionId: string;
  toolId: string;
  operation: string;
  description: string;
  input: Record<string, unknown>;
  dependsOn: string[];
  expectedOutcome: string;
  executionMode: ExecutionMode;
  permissionLevel: AgentTool["permissionLevel"];
  status: StepStatus;
}

export interface BrainTaskPlan {
  taskId: string;
  summary: string;
  status: TaskStatus;
  steps: BrainPlannedStep[];
}

export type BrainPlanResult =
  | {
      success: true;
      plan: BrainTaskPlan;
    }
  | {
      success: false;
      code:
        | "invalid_brain_result"
        | "not_ready"
        | "unknown_capability"
        | "tool_unavailable"
        | "invalid_input"
        | "invalid_dependencies";
      reason: string;
      validationErrors?: string[];
    };

export interface CreateBrainPlanInput {
  taskId: string;
  brainResult: BrainResult;
  connectedConnectorIds?: string[];
}

/**
 * Checks model-provided inputs against the trusted
 * registered tool input schema.
 */
function validateToolInput(
  tool: AgentTool,
  input: Record<string, unknown>,
): string | null {
  const schema = tool.inputSchema;
  const allowedFields = Object.keys(schema);

  for (const field of allowedFields) {
    const value = input[field];

    if (
      value === undefined ||
      value === null ||
      value === ""
    ) {
      return `Missing required input: ${field}`;
    }

    const expectedType = schema[field];

    if (typeof expectedType === "string") {
      if (typeof value !== expectedType) {
        return `Invalid type for ${field}. Expected ${expectedType}.`;
      }
    }
  }

  for (const field of Object.keys(input)) {
    if (!allowedFields.includes(field)) {
      return `Unsupported input field: ${field}`;
    }
  }

  return null;
}

/**
 * Produces a dependency-safe action order.
 * Dependencies always appear before dependent actions.
 */
function sortActionsByDependencies(
  actions: BrainAction[],
): BrainAction[] | null {
  const actionMap = new Map(
    actions.map((action) => [action.id, action]),
  );

  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const action of actions) {
    const dependencies = [...new Set(action.dependsOn)];

    indegree.set(action.id, dependencies.length);

    for (const dependency of dependencies) {
      if (!actionMap.has(dependency)) {
        return null;
      }

      const current = dependents.get(dependency) ?? [];
      current.push(action.id);
      dependents.set(dependency, current);
    }
  }

  const queue = actions
    .filter((action) => indegree.get(action.id) === 0)
    .map((action) => action.id);

  const sorted: BrainAction[] = [];

  while (queue.length > 0) {
    const currentId = queue.shift();

    if (!currentId) continue;

    const currentAction = actionMap.get(currentId);

    if (!currentAction) return null;

    sorted.push(currentAction);

    for (const dependentId of dependents.get(currentId) ?? []) {
      const nextDegree =
        (indegree.get(dependentId) ?? 0) - 1;

      indegree.set(dependentId, nextDegree);

      if (nextDegree === 0) {
        queue.push(dependentId);
      }
    }
  }

  return sorted.length === actions.length ? sorted : null;
}

/**
 * Converts a validated BrainResult into a trusted task plan.
 *
 * This function does not execute tools or grant permissions.
 */
export function createBrainTaskPlan(
  input: CreateBrainPlanInput,
): BrainPlanResult {
  const {
    taskId,
    brainResult,
    connectedConnectorIds = [],
  } = input;

  if (!taskId.trim()) {
    return {
      success: false,
      code: "invalid_brain_result",
      reason: "A task ID is required.",
    };
  }

  const validation = validateBrainResult(brainResult);

  if (!validation.valid || !validation.data) {
    return {
      success: false,
      code: "invalid_brain_result",
      reason: "Brain result failed contract validation.",
      validationErrors: validation.errors,
    };
  }

  const result = validation.data;

  if (result.decision !== "ready") {
    return {
      success: false,
      code: "not_ready",
      reason:
        result.decision === "needs_clarification"
          ? "The task needs clarification before planning."
          : "The requested task is unsupported.",
    };
  }

  const resolvedActions: Array<{
    action: BrainAction;
    tool: AgentTool;
  }> = [];

  for (const action of result.actions) {
    const tool = getAgentTool(action.capability);

    if (!tool) {
      return {
        success: false,
        code: "unknown_capability",
        reason: `Unknown capability: ${action.capability}`,
      };
    }

    const availability = checkToolAvailability(tool, {
      connectedConnectorIds,
    });

    if (!availability.available) {
      return {
        success: false,
        code: "tool_unavailable",
        reason:
          availability.reason ?? "The required tool is unavailable.",
      };
    }

    const inputError = validateToolInput(tool, action.input);

    if (inputError) {
      return {
        success: false,
        code: "invalid_input",
        reason: `${action.id}: ${inputError}`,
      };
    }

    resolvedActions.push({ action, tool });
  }

  const orderedActions = sortActionsByDependencies(
    resolvedActions.map((item) => item.action),
  );

  if (!orderedActions) {
    return {
      success: false,
      code: "invalid_dependencies",
      reason: "Action dependencies could not be ordered safely.",
    };
  }

  const toolByActionId = new Map(
    resolvedActions.map((item) => [
      item.action.id,
      item.tool,
    ]),
  );

  const steps: BrainPlannedStep[] = [];

  for (const action of orderedActions) {
    const tool = toolByActionId.get(action.id);

    if (!tool) {
      return {
        success: false,
        code: "unknown_capability",
        reason: `Tool mapping missing for action ${action.id}.`,
      };
    }

    steps.push({
      id: `${taskId}:${action.id}`,
      actionId: action.id,
      toolId: tool.id,
      operation: action.operation,
      description: action.description,
      input: action.input,
      dependsOn: [...action.dependsOn],
      expectedOutcome: action.expectedOutcome,
      executionMode: tool.executionMode,
      permissionLevel: tool.permissionLevel,
      status: "pending",
    });
  }

  return {
    success: true,
    plan: {
      taskId,
      summary: result.userGoal,
      status: "ready",
      steps,
    },
  };
    }
