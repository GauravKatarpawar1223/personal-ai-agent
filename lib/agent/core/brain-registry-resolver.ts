import type {
  BrainCapabilityResolver,
  CapabilityResolution,
  ExecutionMode,
} from "./brain-capability-resolver";

import type {
  BrainAdapterRegistry,
  BrainExecutionAdapter,
} from "./brain-adapter-registry";

import {
  verifyTrustedOperation,
} from "./brain-adapter-registry";

import type {
  BrainTaskStep,
} from "./brain-task-graph";

/**
 * Application-controlled adapter registry.
 * Duplicate adapter IDs are rejected.
 */
export class UniversalBrainAdapterRegistry
  implements BrainAdapterRegistry
{
  private readonly adapters: Map<string, BrainExecutionAdapter>;

  constructor(adapters: BrainExecutionAdapter[]) {
    this.adapters = new Map();

    for (const adapter of adapters) {
      if (
        !adapter.id ||
        this.adapters.has(adapter.id)
      ) {
        throw new Error(
          `Invalid or duplicate adapter ID: ${adapter.id}`,
        );
      }

      this.adapters.set(adapter.id, adapter);
    }
  }

  getAdapter(
    adapterId: string,
  ): BrainExecutionAdapter | undefined {
    return this.adapters.get(adapterId);
  }

  listAdapters(): BrainExecutionAdapter[] {
    return Array.from(this.adapters.values());
  }
}

/**
 * Resolves generic task steps using trusted adapters.
 *
 * Preferred order:
 * API -> Browser -> Android -> Local
 *
 * The resolver never executes a task.
 */
export class UniversalBrainCapabilityResolver
  implements BrainCapabilityResolver
{
  readonly id = "universal-capability-resolver";

  private readonly modePriority: ExecutionMode[] = [
    "api",
    "browser",
    "android",
    "local",
  ];

  constructor(
    private readonly registry: BrainAdapterRegistry,
  ) {}

  async resolve(input: {
    step: BrainTaskStep;
  }): Promise<CapabilityResolution> {
    const step = input.step;

    const adapters = this.registry
      .listAdapters()
      .sort(
        (a, b) =>
          this.modePriority.indexOf(a.mode) -
          this.modePriority.indexOf(b.mode),
      );

    const inputErrors: string[] = [];

    for (const adapter of adapters) {
      let available = false;

      try {
        available = await adapter.isAvailable();
      } catch {
        available = false;
      }

      if (!available) {
        continue;
      }

      let operations;

      try {
        operations = await adapter.discoverOperations(step);
      } catch {
        continue;
      }

      for (const operation of operations) {
        if (
          operation.adapterId !== adapter.id ||
          operation.mode !== adapter.mode
        ) {
          continue;
        }

        const check = await verifyTrustedOperation(
          this.registry,
          step,
          operation,
        );

        if (check.valid) {
          return {
            status: "resolved",
            stepId: step.id,
            operation: check.operation,
            validatedInput: check.validatedInput,
            alternatives: [],
          };
        }

        if (check.reason === "invalid_input") {
          inputErrors.push(...check.errors);
        }
      }
    }

    if (inputErrors.length > 0) {
      return {
        status: "needs_information",
        stepId: step.id,
        missingInformation: inputErrors,
        reason:
          "An available adapter was found, but the task input needs correction or more information.",
      };
    }

    return {
      status: "unavailable",
      stepId: step.id,
      reason:
        "The task was understood, but no registered and available adapter can currently handle it.",
      suggestedNextStep:
        "Register a suitable trusted API, browser, Android or local adapter.",
    };
  }
}

