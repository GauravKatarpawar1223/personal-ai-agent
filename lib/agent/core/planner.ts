
import type {
  PlanTaskInput,
  TaskPlan,
  TaskStep,
} from "./types";

import { getAgentTool } from "../tools/registry";
import { checkToolAvailability } from "../tools/availability";

export type PlanResult =
  | { success: true; plan: TaskPlan }
  | { success: false; reason: string };

export function createTaskPlan(
  request: PlanTaskInput,
  connectedConnectorIds: string[] = []
): PlanResult {
  const tool = getAgentTool(request.toolId);

  if (!tool) {
    return {
      success: false,
      reason: `Unknown tool: ${request.toolId}`,
    };
  }

  const availability = checkToolAvailability(tool, {
    connectedConnectorIds,
  });

  if (!availability.available) {
    return {
      success: false,
      reason: availability.reason ?? "Tool is unavailable.",
    };
  }

  const requiredFields = Object.keys(tool.inputSchema);

  const missingFields = requiredFields.filter((field) => {
    const value = request.input[field];

    return (
      value === undefined ||
      value === null ||
      value === ""
    );
  });

  if (missingFields.length > 0) {
    return {
      success: false,
      reason: `Missing required information: ${missingFields.join(", ")}`,
    };
  }

  const step: TaskStep = {
    id: crypto.randomUUID(),
    toolId: tool.id,
    description: tool.description,
    input: request.input,
    executionMode: tool.executionMode,
    permissionLevel: tool.permissionLevel,
    status: "pending",
  };

  return {
    success: true,
    plan: {
      taskId: request.taskId,
      summary: request.summary,
      steps: [step],
      status: "ready",
    },
  };
}
