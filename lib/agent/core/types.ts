import type { PermissionLevel, Tool } from "@/lib/types";

export type ExecutionMode = "api" | "browser" | "android" | "local";

export type TaskStatus =
  | "understanding"
  | "planning"
  | "ready"
  | "running"
  | "waiting_for_approval"
  | "needs_information"
  | "completed"
  | "failed";

export type StepStatus =
  | "pending"
  | "running"
  | "waiting_for_approval"
  | "completed"
  | "failed"
  | "skipped";

export interface AgentTask {
  id: string;
  userId: string;
  input: string;
  status: TaskStatus;
  createdAt: string;
}

export interface AgentTool extends Tool {
  executionMode: ExecutionMode;
  requiresConnection: boolean;
}

export interface TaskStep {
  id: string;
  toolId: string;
  description: string;
  input: Record<string, unknown>;
  executionMode: ExecutionMode;
  permissionLevel: PermissionLevel;
  status: StepStatus;
}

export interface TaskPlan {
  taskId: string;
  summary: string;
  steps: TaskStep[];
  status: TaskStatus;
}

export interface ToolExecutionResult {
  status: "completed" | "failed" | "needs_information";
  message: string;
  toolId: string;
  data?: unknown;
}

export interface ToolAvailability {
  available: boolean;
  reason?: string;
}

export interface PlanTaskInput {
  taskId: string;
  toolId: string;
  input: Record<string, unknown>;
  summary: string;
}
