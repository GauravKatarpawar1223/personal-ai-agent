import {
  validateTaskGraph,
  type BrainTaskGraph,
} from "./brain-task-graph";

export const UNIVERSAL_BRAIN_VERSION = "2.0" as const;

export type UniversalBrainDecision =
  | "ready"
  | "needs_clarification";

export interface UniversalIntent {
  domain: string;
  action: string;
  description: string;
}

export interface UniversalEntity {
  id: string;
  type: string;
  value: string | number | boolean | null;
  sourceText?: string;
}

export interface UniversalConstraint {
  id: string;
  description: string;
  source: "explicit" | "conversation" | "inferred";
  strength: "hard" | "soft";
}

export interface UniversalReference {
  text: string;
  resolved: boolean;
  resolvedValue?: string;
}

export interface UniversalClarification {
  id: string;
  question: string;
  reason: string;
  blocking: boolean;
}

export interface UniversalBrainResult {
  version: typeof UNIVERSAL_BRAIN_VERSION;
  decision: UniversalBrainDecision;
  language: string;
  userGoal: string;

  primaryIntent: UniversalIntent;
  subIntents: UniversalIntent[];

  entities: UniversalEntity[];
  constraints: UniversalConstraint[];
  references: UniversalReference[];

  assumptions: string[];
  uncertainties: string[];
  clarificationQuestions: UniversalClarification[];

  taskGraph: BrainTaskGraph | null;
}

export interface UniversalBrainValidation {
  valid: boolean;
  errors: string[];
  data?: UniversalBrainResult;
}

type UnknownRecord = Record<string, unknown>;

const MAX_ITEMS = 100;
const MAX_TEXT_LENGTH = 10000;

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

function isIntent(value: unknown): value is UniversalIntent {
  return (
    isRecord(value) &&
    isText(value.domain) &&
    isText(value.action) &&
    isText(value.description)
  );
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

export function validateUniversalBrainResult(
  value: unknown,
): UniversalBrainValidation {
  const errors: string[] = [];

  if (!isRecord(value)) {
    return {
      valid: false,
      errors: ["Brain output must be an object."],
    };
  }

  if (value.version !== UNIVERSAL_BRAIN_VERSION) {
    errors.push("Invalid universal Brain version.");
  }

  if (
    value.decision !== "ready" &&
    value.decision !== "needs_clarification"
  ) {
    errors.push("Invalid Brain decision.");
  }

  if (!isText(value.language)) {
    errors.push("language is required.");
  }

  if (!isText(value.userGoal)) {
    errors.push("userGoal is required.");
  }

  if (!isIntent(value.primaryIntent)) {
    errors.push("primaryIntent is invalid.");
  }

  const arrayFields = [
    "subIntents",
    "entities",
    "constraints",
    "references",
    "assumptions",
    "uncertainties",
    "clarificationQuestions",
  ];

  for (const field of arrayFields) {
    if (!Array.isArray(value[field])) {
      errors.push(`${field} must be an array.`);
    } else if ((value[field] as unknown[]).length > MAX_ITEMS) {
      errors.push(`${field} exceeds the maximum item count.`);
    }
  }

  const subIntents = Array.isArray(value.subIntents)
    ? value.subIntents
    : [];

  if (!subIntents.every(isIntent)) {
    errors.push("One or more subIntents are invalid.");
  }

  const entities = Array.isArray(value.entities)
    ? value.entities
    : [];

  const entityIds: string[] = [];

  entities.forEach((item) => {
    if (
      !isRecord(item) ||
      !isText(item.id) ||
      !isText(item.type) ||
      !isScalar(item.value) ||
      (item.sourceText !== undefined && !isText(item.sourceText))
    ) {
      errors.push("An entity is invalid.");
      return;
    }

    entityIds.push(item.id);
  });

  if (new Set(entityIds).size !== entityIds.length) {
    errors.push("Entity IDs must be unique.");
  }

  const constraints = Array.isArray(value.constraints)
    ? value.constraints
    : [];

  constraints.forEach((item) => {
    if (
      !isRecord(item) ||
      !isText(item.id) ||
      !isText(item.description) ||
      !["explicit", "conversation", "inferred"].includes(
        String(item.source),
      ) ||
      !["hard", "soft"].includes(String(item.strength))
    ) {
      errors.push("A constraint is invalid.");
    }
  });

  const references = Array.isArray(value.references)
    ? value.references
    : [];

  references.forEach((item) => {
    if (
      !isRecord(item) ||
      !isText(item.text) ||
      typeof item.resolved !== "boolean" ||
      (item.resolved && !isText(item.resolvedValue)) ||
      (item.resolvedValue !== undefined && !isText(item.resolvedValue))
    ) {
      errors.push("A reference is invalid.");
    }
  });

  const questions = Array.isArray(value.clarificationQuestions)
    ? value.clarificationQuestions
    : [];

  questions.forEach((item) => {
    if (
      !isRecord(item) ||
      !isText(item.id) ||
      !isText(item.question) ||
      !isText(item.reason) ||
      typeof item.blocking !== "boolean"
    ) {
      errors.push("A clarification question is invalid.");
    }
  });

  if (!isTextArray(value.assumptions)) {
    errors.push("assumptions are invalid.");
  }

  if (!isTextArray(value.uncertainties)) {
    errors.push("uncertainties are invalid.");
  }

  if (value.decision === "needs_clarification") {
    if (
      !questions.some(
        (item) => isRecord(item) && item.blocking === true,
      )
    ) {
      errors.push("A blocking clarification question is required.");
    }

    if (value.taskGraph !== null) {
      errors.push("Task graph must be null while clarification is blocking.");
    }
  }

  if (value.decision === "ready") {
    if (questions.some(
      (item) => isRecord(item) && item.blocking === true,
    )) {
      errors.push("Ready result cannot contain blocking questions.");
    }

    const graphResult = validateTaskGraph(value.taskGraph);

    if (!graphResult.valid) {
      errors.push(
        ...graphResult.errors.map(
          (error) => `Task graph: ${error}`,
        ),
      );
    } else if (
      graphResult.graph?.originalGoal !== value.userGoal
    ) {
      errors.push("Task graph goal must match the original user goal.");
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    data: value as unknown as UniversalBrainResult,
  };
    }
            
