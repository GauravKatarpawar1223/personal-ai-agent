import { TOOL_REGISTRY } from "@/lib/agent/tools";
import type { AgentTool, ExecutionMode } from "../core/types";

function getExecutionMode(toolId: string, connectorId: string): ExecutionMode {
  if (toolId === "calculator" || toolId === "date_time") {
    return "local";
  }

  if (connectorId === "browser") {
    return "browser";
  }

  return "api";
}

function requiresConnection(connectorId: string): boolean {
  return [
    "google_calendar",
    "gmail",
    "google_tasks",
    "whatsapp",
  ].includes(connectorId);
}

export const AGENT_TOOL_REGISTRY: AgentTool[] =
  TOOL_REGISTRY.map((tool) => ({
    ...tool,
    executionMode: getExecutionMode(tool.id, tool.connectorId),
    requiresConnection: requiresConnection(tool.connectorId),

    // The current message executor does not actually send messages.
    // Do not advertise it as executable.
    available:
      tool.id === "message.send" ? false : tool.available,
  }));

export function getAgentTool(
  toolId: string
): AgentTool | undefined {
  return AGENT_TOOL_REGISTRY.find((tool) => tool.id === toolId);
}

export function listAgentTools(): AgentTool[] {
  return [...AGENT_TOOL_REGISTRY];
}
