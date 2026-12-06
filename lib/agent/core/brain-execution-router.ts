import type { ExecutionMode } from "./types";
import type { BrainPlannedStep } from "./brain-planner";

import type {
  ExecutionAdapter,
  ExecutionAdapterContext,
} from "./brain-execution-adapter";

export interface ResolveExecutionInput {
  step: BrainPlannedStep;
  context: ExecutionAdapterContext;
  adapters: ExecutionAdapter[];

  /**
   * Optional execution preference.
   * Example: API first, then browser, then Android.
   */
  preferredModes?: ExecutionMode[];
}

export interface AdapterAttempt {
  adapterId: string;
  mode: ExecutionMode;
  reason: string;
}

export type ExecutionRouteResult =
  | {
      success: true;
      adapter: ExecutionAdapter;
      attempts: AdapterAttempt[];
    }
  | {
      success: false;
      reason: string;
      attempts: AdapterAttempt[];
    };

function getModeRank(
  mode: ExecutionMode,
  preferredModes: ExecutionMode[]
): number {
  const index = preferredModes.indexOf(mode);

  return index === -1
    ? preferredModes.length
    : index;
}

/**
 * Resolves the best available execution adapter.
 *
 * This function only selects an adapter.
 * It does not execute the task.
 */
export async function resolveExecutionAdapter(
  input: ResolveExecutionInput
): Promise<ExecutionRouteResult> {
  const {
    step,
    context,
    adapters,
    preferredModes = ["api", "browser", "android", "local"],
  } = input;

  const attempts: AdapterAttempt[] = [];

  const candidates = [...adapters].sort((a, b) => {
    const rankDifference =
      getModeRank(a.mode, preferredModes) -
      getModeRank(b.mode, preferredModes);

    if (rankDifference !== 0) {
      return rankDifference;
    }

    return b.priority - a.priority;
  });

  for (const adapter of candidates) {
    let canHandle = false;

    try {
      canHandle = adapter.canHandle(step);
    } catch {
      attempts.push({
        adapterId: adapter.id,
        mode: adapter.mode,
        reason: "Adapter capability check failed.",
      });

      continue;
    }

    if (!canHandle) {
      continue;
    }

    try {
      const availability =
        await adapter.checkAvailability(context);

      if (!availability.available) {
        attempts.push({
          adapterId: adapter.id,
          mode: adapter.mode,
          reason:
            availability.reason ??
            "Adapter is currently unavailable.",
        });

        continue;
      }

      return {
        success: true,
        adapter,
        attempts,
      };
    } catch {
      attempts.push({
        adapterId: adapter.id,
        mode: adapter.mode,
        reason: "Adapter availability check failed.",
      });
    }
  }

  return {
    success: false,
    reason:
      attempts.length > 0
        ? "No compatible execution adapter is currently available."
        : "No registered adapter can handle this task.",
    attempts,
  };
}
