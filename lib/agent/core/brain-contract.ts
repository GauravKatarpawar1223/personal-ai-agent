/**
 * Universal Agent Brain Contract
 *
 * Purpose:
 * - Represent the user's actual goal.
 * - Identify primary and secondary intents.
 * - Extract entities, constraints and references.
 * - Detect ambiguity and missing information.
 * - Represent multi-step actions and dependencies.
 *
 * Important:
 * - Model output is untrusted.
 * - This contract does not execute tools.
 * - This contract does not grant permissions.
 * - Permissions must be checked separately by the trusted system.
 */

export const BRAIN_CONTRACT_VERSION = "1.0" as const;

export type BrainDecision =
  | "ready"
  | "needs_clarification"
  | "unsupported";

export interface BrainIntent {
  domain: string;
  action: string;
  description: string;
}

export interface BrainEntity {
  id: string;
  type: string;
  value: string | number | boolean | null;
  normalizedValue?: string | number | boolean | null;
  sourceText?: string;
}

export interface BrainConstraint {
  id: string;
  type: string;
  value: string;
  source: "explicit" | "conversation" | "inferred";
  strength: "hard" | "soft";
}

export interface BrainReference {
  referenceText: string;
  resolved: boolean;
  resolvedValue?: string;
  sourceMessageId?: string;
}

export interface BrainClarification {
  id: string;
  question: string;
  reason: string;
  blocking: boolean;
}

export interface BrainAction {
  id: string;
  capability: string;
  operation: string;
  description: string;
  input: Record<string, unknown>;
  dependsOn: string[];
  expectedOutcome: string;
}

export interface BrainResult {
  contractVersion: typeof BRAIN_CONTRACT_VERSION;

  decision: BrainDecision;
  language: string;
  userGoal: string;

  primaryIntent: BrainIntent;
  subIntents: BrainIntent[];

  entities: BrainEntity[];
  constraints: BrainConstraint[];
  references: BrainReference[];

  assumptions: string[];
  uncertainties: string[];

  clarificationQuestions: BrainClarification[];

  actions: BrainAction[];
}

export interface BrainValidationResult {
  valid: boolean;
  errors: string[];
  data?: BrainResult;
}

type UnknownRecord = Record<string, unknown>;

const MAX_ACTIONS = 50;
const MAX_ENTITIES = 100;
const MAX_CLARIFICATIONS = 20;
const MAX_TEXT_LENGTH = 10000;

/* ---------------------------------
   Basic validation helpers
---------------------------------- */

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

function isOptionalText(value: unknown): boolean {
  return value === undefined || isText(value);
}

function isScalar(
  value: unknown,
): value is string | number | boolean | null {
  if (value === null) return true;

  if (typeof value === "string") {
    return value.length <= MAX_TEXT_LENGTH;
  }

  if (typeof value === "number") {
    return Number.isFinite(value);
  }

  return typeof value === "boolean";
}

function isTextArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every(isText)
  );
}

function isIntent(value: unknown): value is BrainIntent {
  return (
    isRecord(value) &&
    isText(value.domain) &&
    isText(value.action) &&
    isText(value.description)
  );
}

function hasUniqueIds(ids: string[]): boolean {
  return new Set(ids).size === ids.length;
}

/* ---------------------------------
   Action dependency validation
---------------------------------- */

function validateActionDependencies(
  actions: BrainAction[],
  errors: string[],
): void {
  const actionMap = new Map<string, BrainAction>();

  for (const action of actions) {
    actionMap.set(action.id, action);
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();

  // Check missing and self dependencies.
  for (const action of actions) {
    for (const dependency of action.dependsOn) {
      if (!actionMap.has(dependency)) {
        errors.push(
          `Unknown dependency "${dependency}" in action "${action.id}".`,
        );
      }

      if (dependency === action.id) {
        errors.push(
          `Action "${action.id}" cannot depend on itself.`,
        );
      }
    }
  }

  // Detect dependency cycles.
  function visit(id: string): void {
    if (visited.has(id)) return;

    if (visiting.has(id)) {
      errors.push(
        `Dependency cycle detected at "${id}".`,
      );
      return;
    }

    visiting.add(id);

    const action = actionMap.get(id);

    if (action) {
      for (const dependency of action.dependsOn) {
        if (actionMap.has(dependency)) {
          visit(dependency);
        }
      }
    }

    visiting.delete(id);
    visited.add(id);
  }

  for (const action of actions) {
    visit(action.id);
  }
}

/* ---------------------------------
   Main Brain result validator
---------------------------------- */

export function validateBrainResult(
  value: unknown,
): BrainValidationResult {
  const errors: string[] = [];

  if (!isRecord(value)) {
    return {
      valid: false,
      errors: ["Output must be a JSON object."],
    };
  }

  // Contract version.
  if (value.contractVersion !== BRAIN_CONTRACT_VERSION) {
    errors.push("Invalid contract version.");
  }

  // Decision.
  const validDecisions: BrainDecision[] = [
    "ready",
    "needs_clarification",
    "unsupported",
  ];

  if (
    !validDecisions.includes(
      value.decision as BrainDecision,
    )
  ) {
    errors.push("Invalid decision.");
  }

  // Basic information.
  if (!isText(value.language)) {
    errors.push("language is required.");
  }

  if (!isText(value.userGoal)) {
    errors.push("userGoal is required.");
  }

  if (!isIntent(value.primaryIntent)) {
    errors.push("primaryIntent is invalid.");
  }

  // Required arrays.
  const arrayFields = [
    "subIntents",
    "entities",
    "constraints",
    "references",
    "assumptions",
    "uncertainties",
    "clarificationQuestions",
    "actions",
  ];

  for (const field of arrayFields) {
    if (!Array.isArray(value[field])) {
      errors.push(`${field} must be an array.`);
    }
  }

  /* ---------------------------------
     Validate sub-intents
  ---------------------------------- */

  const subIntents = Array.isArray(value.subIntents)
    ? value.subIntents
    : [];

  subIntents.forEach((item, index) => {
    if (!isIntent(item)) {
      errors.push(
        `Invalid subIntent at index ${index}.`,
      );
    }
  });

  /* ---------------------------------
     Validate entities
  ---------------------------------- */

  const entities: BrainEntity[] = [];

  const rawEntities = Array.isArray(value.entities)
    ? value.entities
    : [];

  if (rawEntities.length > MAX_ENTITIES) {
    errors.push(
      `Maximum ${MAX_ENTITIES} entities allowed.`,
    );
  }

  rawEntities.forEach((item, index) => {
    if (
      !isRecord(item) ||
      !isText(item.id) ||
      !isText(item.type) ||
      !isScalar(item.value) ||
      (
        item.normalizedValue !== undefined &&
        !isScalar(item.normalizedValue)
      ) ||
      !isOptionalText(item.sourceText)
    ) {
      errors.push(
        `Invalid entity at index ${index}.`,
      );
      return;
    }

    entities.push(item as unknown as BrainEntity);
  });

  /* ---------------------------------
     Validate constraints
  ---------------------------------- */

  const constraints: BrainConstraint[] = [];

  const rawConstraints = Array.isArray(value.constraints)
    ? value.constraints
    : [];

  rawConstraints.forEach((item, index) => {
    if (
      !isRecord(item) ||
      !isText(item.id) ||
      !isText(item.type) ||
      !isText(item.value) ||
      !["explicit", "conversation", "inferred"].includes(
        String(item.source),
      ) ||
      !["hard", "soft"].includes(
        String(item.strength),
      )
    ) {
      errors.push(
        `Invalid constraint at index ${index}.`,
      );
      return;
    }

    constraints.push(item as unknown as BrainConstraint);
  });

  /* ---------------------------------
     Validate references
  ---------------------------------- */

  const references: BrainReference[] = [];

  const rawReferences = Array.isArray(value.references)
    ? value.references
    : [];

  rawReferences.forEach((item, index) => {
    if (
      !isRecord(item) ||
      !isText(item.referenceText) ||
      typeof item.resolved !== "boolean" ||
      (
        item.resolved &&
        !isText(item.resolvedValue)
      ) ||
      !isOptionalText(item.resolvedValue) ||
      !isOptionalText(item.sourceMessageId)
    ) {
      errors.push(
        `Invalid reference at index ${index}.`,
      );
      return;
    }

    references.push(item as unknown as BrainReference);
  });

  /* ---------------------------------
     Validate clarification questions
  ---------------------------------- */

  const questions: BrainClarification[] = [];

  const rawQuestions = Array.isArray(
    value.clarificationQuestions,
  )
    ? value.clarificationQuestions
    : [];

  if (rawQuestions.length > MAX_CLARIFICATIONS) {
    errors.push(
      `Maximum ${MAX_CLARIFICATIONS} clarification questions allowed.`,
    );
  }

  rawQuestions.forEach((item, index) => {
    if (
      !isRecord(item) ||
      !isText(item.id) ||
      !isText(item.question) ||
      !isText(item.reason) ||
      typeof item.blocking !== "boolean"
    ) {
      errors.push(
        `Invalid clarification at index ${index}.`,
      );
      return;
    }

    questions.push(
      item as unknown as BrainClarification,
    );
  });

  /* ---------------------------------
     Validate actions
  ---------------------------------- */

  const actions: BrainAction[] = [];

  const rawActions = Array.isArray(value.actions)
    ? value.actions
    : [];

  if (rawActions.length > MAX_ACTIONS) {
    errors.push(
      `Maximum ${MAX_ACTIONS} actions allowed per task.`,
    );
  }

  rawActions.forEach((item, index) => {
    if (
      !isRecord(item) ||
      !isText(item.id) ||
      !isText(item.capability) ||
      !isText(item.operation) ||
      !isText(item.description) ||
      !isRecord(item.input) ||
      !isTextArray(item.dependsOn) ||
      !isText(item.expectedOutcome)
    ) {
      errors.push(
        `Invalid action at index ${index}.`,
      );
      return;
    }

    actions.push(item as unknown as BrainAction);
  });

  /* ---------------------------------
     Validate assumptions and uncertainties
  ---------------------------------- */

  if (!isTextArray(value.assumptions)) {
    errors.push("Invalid assumptions.");
  }

  if (!isTextArray(value.uncertainties)) {
    errors.push("Invalid uncertainties.");
  }

  /* ---------------------------------
     Validate unique IDs
  ---------------------------------- */

  if (!hasUniqueIds(actions.map((item) => item.id))) {
    errors.push("Action IDs must be unique.");
  }

  if (!hasUniqueIds(entities.map((item) => item.id))) {
    errors.push("Entity IDs must be unique.");
  }

  if (!hasUniqueIds(questions.map((item) => item.id))) {
    errors.push("Clarification IDs must be unique.");
  }

  /* ---------------------------------
     Validate action dependencies
  ---------------------------------- */

  validateActionDependencies(actions, errors);

  /* ---------------------------------
     Validate decision consistency
  ---------------------------------- */

  if (
    value.decision === "ready" &&
    questions.some((item) => item.blocking)
  ) {
    errors.push(
      "Ready task cannot have blocking questions.",
    );
  }

  if (
    value.decision === "needs_clarification" &&
    questions.length === 0
  ) {
    errors.push(
      "Clarification question is required.",
    );
  }

  if (
    value.decision === "ready" &&
    actions.length === 0
  ) {
    errors.push(
      "Ready task must contain at least one action.",
    );
  }

  if (
    value.decision === "unsupported" &&
    actions.length > 0
  ) {
    errors.push(
      "Unsupported task cannot contain executable actions.",
    );
  }

  /* ---------------------------------
     Return validation result
  ---------------------------------- */

  if (errors.length > 0) {
    return {
      valid: false,
      errors,
    };
  }

  return {
    valid: true,
    errors: [],
    data: value as unknown as BrainResult,
  };
        }
                     
