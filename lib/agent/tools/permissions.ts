
import type { PermissionLevel } from "@/lib/types";
import {
  requiresConfirmation,
  permissionLabel,
} from "@/lib/agent/permissions";

export function checkToolPermission(
  level: PermissionLevel
): {
  allowedToRun: boolean;
  requiresApproval: boolean;
  label: string;
} {
  const requiresApproval = requiresConfirmation(level);

  return {
    allowedToRun: !requiresApproval,
    requiresApproval,
    label: permissionLabel(level),
  };
}
