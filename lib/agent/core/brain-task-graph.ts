
/**
 * Universal Task Graph
 *
 * Describes what needs to be accomplished without assuming
 * which tool, API, browser or device will execute it.
 *
 * Model output is untrusted.
 * Risk hints are not permissions.
 * This file never executes actions.
 */

export const TASK_GRAPH_VERSION = "1.0" as const;

export type TaskStepRiskHint =
  | "low"
  | "moderate"
  | "high"
  | "unknown";

export interface BrainTaskStep {
  id: string;

  /** What this step is intended to accomplish. */
  goal: string;

  /** Additional explanation of the work. */
  description: string;

  /** Broad domain, such as research, communication or scheduling. */
  domain: string;

  /** Optional target, such as a website, app or service. */
  target?: string;

  /** Information needed to perform this step. */
  parameters: Record<string, unknown>;

  /** IDs of steps that must finish first. */
  dependsOn: string[];

  /** What a successful result should establish. */
  expectedOutcome: string;

  /** How the system can verify the outcome. */
  completionCriteria: string[];

  /**
   * Model-provided hint only.
   * Trusted permission checks must classify the real operation.
   */
  riskHint: TaskStepRiskHint;
}

export interface BrainTaskGraph {
  version: typeof TASK_GRAPH_VERSION;
  originalGoal: string;
  summary: string;
  steps: BrainTaskStep[];
}

export interface TaskGraphValidationResult {
  valid: boolean;
  errors: string[];
  graph?: BrainTaskGraph;
}

const MAX_STEPS = 50;
const MAX_TEXT_LENGTH = 10000;

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function isText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= MAX_TEXT_LENGTH
  );
}

function isTextArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isText);
}

function isRiskHint(value: unknown): value is TaskStepRiskHint {
  return (
    value === "low" ||
    value === "moderate" ||
    value === "high" ||
    value === "unknown"
  );
}

function validateDependencies(
  steps: BrainTaskStep[],
  errors: string[],
): void {
  const stepMap = new Map(steps.map((step) => [step.id, step]));

  const visiting = new Set<string>();
  const visited = new Set<string>();

  for (const step of steps) {
    if (new Set(step.dependsOn).size !== step.dependsOn.length) {
      errors.push(`Duplicate dependencies in step "${step.id}".`);
    }

    for (const dependency of step.dependsOn) {
      if (!stepMap.has(dependency)) {
        errors.push(
          `Unknown dependency "${dependency}" in step "${step.id}".`,
        );
      }

      if (dependency === step.id) {
        errors.push(`Step "${step.id}" cannot depend on itself.`);
      }
    }
  }

  function visit(id: string): void {
    if (visited.has(id)) return;

    if (visiting.has(id)) {
      errors.push(`Dependency cycle detected at "${id}".`);
      return;
    }

    visiting.add(id);

    const step = stepMap.get(id);

    if (step) {
      for (const dependency of step.dependsOn) {
        if (stepMap.has(dependency)) {
          visit(dependency);
        }
      }
    }

    visiting.delete(id);
    visited.add(id);
  }

  for (const step of steps) {
    visit(step.id);
  }
}

export function validateTaskGraph(
  value: unknown,
): TaskGraphValidationResult {
  const errors: string[] = [];

  if (!isRecord(value)) {
    return { valid: false, errors: ["Graph must be an object."] };
  }

  if (value.version !== TASK_GRAPH_VERSION) {
    errors.push("Invalid task graph version.");
  }

  if (!isText(value.originalGoal)) {
    errors.push("originalGoal is required.");
  }

  if (!isText(value.summary)) {
    errors.push("summary is required.");
  }

  if (!Array.isArray(value.steps)) {
    errors.push("steps must be an array.");
  }

  const rawSteps = Array.isArray(value.steps) ? value.steps : [];

  if (rawSteps.length === 0) {
    errors.push("At least one task step is required.");
  }

  if (rawSteps.length > MAX_STEPS) {
    errors.push(`Maximum ${MAX_STEPS} steps allowed.`);
  }

  const steps: BrainTaskStep[] = [];

  rawSteps.forEach((item, index) => {
    if (
      !isRecord(item) ||
      !isText(item.id) ||
      !isText(item.goal) ||
      !isText(item.description) ||
      !isText(item.domain) ||
      !isText(item.expectedOutcome) ||
      !isTextArray(item.dependsOn) ||
      !isTextArray(item.completionCriteria) ||
      !isRecord(item.parameters) ||
      !isRiskHint(item.riskHint) ||
      (item.target !== undefined && !isText(item.target))
    ) {
      errors.push(`Invalid task step at index ${index}.`);
      return;
    }

    steps.push(item as unknown as BrainTaskStep);
  });

  if (new Set(steps.map((step) => step.id)).size !== steps.length) {
    errors.push("Task step IDs must be unique.");
  }

  validateDependencies(steps, errors);

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    graph: value as unknown as BrainTaskGraph,
  };
           }
