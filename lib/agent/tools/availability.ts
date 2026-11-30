import type {
  AgentTool,
  ToolAvailability,
} from "../core/types";

export interface AvailabilityContext {
  connectedConnectorIds?: string[];
}

export function checkToolAvailability(
  tool: AgentTool,
  context: AvailabilityContext = {}
): ToolAvailability {
  if (!tool.available) {
    return {
      available: false,
      reason: `${tool.name} is not implemented yet.`,
    };
  }

  if (tool.requiresConnection) {
    const connected = context.connectedConnectorIds ?? [];

    if (!connected.includes(tool.connectorId)) {
      return {
        available: false,
        reason: `Connect ${tool.connectorId} before using ${tool.name}.`,
      };
    }
  }

  return { available: true };
}
