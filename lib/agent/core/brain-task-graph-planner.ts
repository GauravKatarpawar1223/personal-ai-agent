import {
  validateTaskGraph,
  type BrainTaskGraph,
  type BrainTaskStep,
} from "./brain-task-graph";

/**
 * Provider-independent planner for the Universal Brain.
 * Only validates and orders generic task steps.
 * It does not select tools, grant permissions, or execute actions.
 */
export type BrainGraphPlanResult =
  | {
      valid: true;
      graph: BrainTaskGraph;
      orderedSteps: BrainTaskStep[];
    }
  | {
      valid: false;
      errors: string[];
    };

export function createBrainGraphPlan(
  candidate: unknown,
): BrainGraphPlanResult {
  const validation = validateTaskGraph(candidate);

  if (!validation.valid || !validation.graph) {
    return {
      valid: false,
      errors: validation.errors,
    };
  }

  const graph = validation.graph;

  const stepById = new Map(
    graph.steps.map((step) => [step.id, step]),
  );

  const originalIndex = new Map(
    graph.steps.map((step, index) => [step.id, index]),
  );

  const remainingDependencies = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const step of graph.steps) {
    remainingDependencies.set(step.id, step.dependsOn.length);

    for (const dependencyId of step.dependsOn) {
      const current = dependents.get(dependencyId) ?? [];
      current.push(step.id);
      dependents.set(dependencyId, current);
    }
  }

  const ready = graph.steps
    .filter(
      (step) => remainingDependencies.get(step.id) === 0,
    )
    .map((step) => step.id)
    .sort(
      (a, b) =>
        (originalIndex.get(a) ?? 0) -
        (originalIndex.get(b) ?? 0),
    );

  const orderedSteps: BrainTaskStep[] = [];

  while (ready.length > 0) {
    const stepId = ready.shift();

    if (!stepId) break;

    const step = stepById.get(stepId);

    if (!step) {
      return {
        valid: false,
        errors: [`Task step "${stepId}" was not found.`],
      };
    }

    orderedSteps.push(step);

    for (const dependentId of dependents.get(stepId) ?? []) {
      const remaining =
        (remainingDependencies.get(dependentId) ?? 0) - 1;

      remainingDependencies.set(dependentId, remaining);

      if (remaining === 0) {
        ready.push(dependentId);

        ready.sort(
          (a, b) =>
            (originalIndex.get(a) ?? 0) -
            (originalIndex.get(b) ?? 0),
        );
      }
    }
  }

  if (orderedSteps.length !== graph.steps.length) {
    return {
      valid: false,
      errors: [
        "Task graph could not be fully ordered.",
      ],
    };
  }

  return {
    valid: true,
    graph,
    orderedSteps,
  };
}
