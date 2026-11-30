import type { ToolExecutionResult } from "../core/types";

export function createExecutionResult(
  toolId: string,
  status: ToolExecutionResult["status"],
  message: string,
  data?: unknown
): ToolExecutionResult {
  return {
    toolId,
    status,
    message,
    ...(data !== undefined ? { data } : {}),
  };
}
