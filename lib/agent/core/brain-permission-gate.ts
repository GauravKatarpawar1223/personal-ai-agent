
import type { BrainPlannedStep } from "./brain-planner";
import { getAgentTool } from "../tools/registry";
import { checkToolPermission } from "../tools/permissions";

export type BrainPermissionDecision =
  | {
      allowed: true;
      status: "allowed";
      toolId: string;
      permissionLevel: "read" | "prepare";
      requiresApproval: false;
      label: string;
    }
  | {
      allowed: false;
      status: "approval_required";
      toolId: string;
      permissionLevel: "execute";
      requiresApproval: true;
      label: string;
      reason: string;
    }
  | {
      allowed: false;
      status: "denied";
      toolId: string;
      requiresApproval: false;
      reason: string;
    };

/**
 * Trusted operation mapping.
 * The model cannot choose or change these permissions.
 */
const TRUSTED_OPERATIONS: Record<string, string> = {
  "calendar.search": "search",
  "calendar.create": "create",
  "calendar.update": "update",
  "calendar.delete": "delete",

  calculator: "calculate",
  date_time: "get_current_datetime",

  "gmail.draft_email": "draft_email",
  "gmail.send_email": "send_email",

  "tasks.create_task": "create_task",

  "message.prepare": "prepare_message",
  "message.send": "send_message",

  "web.research": "research",
};

function denied(
  toolId: string,
  reason: string,
): BrainPermissionDecision {
  return {
    allowed: false,
    status: "denied",
    toolId,
    requiresApproval: false,
    reason,
  };
}

/**
 * Evaluates permission using trusted registry data.
 *
 * READ    -> runs without approval.
 * PREPARE -> runs without approval.
 * EXECUTE -> requires explicit user approval.
 */
export function evaluateBrainStepPermission(
  step: BrainPlannedStep,
): BrainPermissionDecision {
  const tool = getAgentTool(step.toolId);

  if (!tool) {
    return denied(
      step.toolId,
      "This tool is not registered.",
    );
  }

  if (!tool.available) {
    return denied(
      step.toolId,
      "This tool is currently unavailable.",
    );
  }

  const expectedOperation =
    TRUSTED_OPERATIONS[tool.id];

  if (!expectedOperation) {
    return denied(
      step.toolId,
      "No trusted operation policy exists for this tool.",
    );
  }

  if (step.operation !== expectedOperation) {
    return denied(
      step.toolId,
      "The requested operation does not match the trusted tool policy.",
    );
  }

  // Never trust permissionLevel supplied by the LLM or plan.
  // Always read it from the trusted application registry.
  const permission = checkToolPermission(
    tool.permissionLevel,
  );

  if (permission.requiresApproval) {
    return {
      allowed: false,
      status: "approval_required",
      toolId: tool.id,
      permissionLevel: "execute",
      requiresApproval: true,
      label: permission.label,
      reason: "This action needs your explicit approval before execution.",
    };
  }

  return {
    allowed: true,
    status: "allowed",
    toolId: tool.id,
    permissionLevel: tool.permissionLevel,
    requiresApproval: false,
    label: permission.label,
  };
}
