
/**
 * Universal Agent Brain contract.
 * Every user command must use this common structure.
 * Model output is untrusted and must be validated.
 * This contract never grants execution permission.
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

function isRecord(value: unknown): value is UnknownRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isScalar(
  value: unknown,
): value is string | number | boolean | null {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  );
}

function isTextArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isText);
}

function isIntent(value: unknown): value is BrainIntent {
  return (
    isRecord(value) &&
    isText(value.domain) &&
    isText(value.action) &&
    isText(value.description)
  );
}

function validateActionDependencies(
  actions: BrainAction[],
  errors: string[],
): void {
  const actionMap = new Map(
    actions.map((action) => [action.id, action]),
  );

  const visiting = new Set<string>();
  const visited = new Set<string>();

  for (const action of actions) {
    for (const dependency of action.dependsOn) {
      if (!actionMap.has(dependency)) {
        errors.push(
          \`Unknown dependency "\${dependency}" in action "\${action.id}".\`,
        );
      }

      if (dependency === action.id) {
        errors.push(
          \`Action "\${action.id}" cannot depend on itself.\`,
        );
      }
    }
  }

  function visit(id: string): void {
    if (visited.has(id)) return;

    if (visiting.has(id)) {
      errors.push(\`Dependency cycle detected at "\${id}".\`);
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

  if (value.contractVersion !== BRAIN_CONTRACT_VERSION) {
    errors.push("Invalid contract version.");
  }

  if (
    value.decision !== "ready" &&
    value.decision !== "needs_clarification" &&
    value.decision !== "unsupported"
  ) {
    errors.push("Invalid decision.");
  }

  if (!isText(value.language)) errors.push("language is required.");
  if (!isText(value.userGoal)) errors.push("userGoal is required.");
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
    "actions",
  ];

  for (const field of arrayFields) {
    if (!Array.isArray(value[field])) {
      errors.push(\`\${field} must be an array.\`);
    }
  }

  const subIntents = Array.isArray(value.subIntents)
    ? value.subIntents
    : [];

  subIntents.forEach((item, index) => {
    if (!isIntent(item)) {
      errors.push(\`Invalid subIntent at index \${index}.\`);
    }
  });

  const entities: BrainEntity[] = [];
  const rawEntities = Array.isArray(value.entities)
    ? value.entities
    : [];

  rawEntities.forEach((item, index) => {
    if (
      !isRecord(item) ||
      !isText(item.id) ||
      !isText(item.type) ||
      !isScalar(item.value) ||
      (item.normalizedValue !== undefined &&
        !isScalar(item.normalizedValue))
    ) {
      errors.push(\`Invalid entity at index \${index}.\`);
      return;
    }

    entities.push(item as unknown as BrainEntity);
  });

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
      !["hard", "soft"].includes(String(item.strength))
    ) {
      errors.push(\`Invalid constraint at index \${index}.\`);
      return;
    }

    constraints.push(item as unknown as BrainConstraint);
  });

  const references: BrainReference[] = [];
  const rawReferences = Array.isArray(value.references)
    ? value.references
    : [];

  rawReferences.forEach((item, index) => {
    if (
      !isRecord(item) ||
      !isText(item.referenceText) ||
      typeof item.resolved !== "boolean" ||
      (item.resolved && !isText(item.resolvedValue))
    ) {
      errors.push(\`Invalid reference at index \${index}.\`);
      return;
    }

    references.push(item as unknown as BrainReference);
  });

  const questions: BrainClarification[] = [];
  const rawQuestions = Array.isArray(value.clarificationQuestions)
    ? value.clarificationQuestions
    : [];

  rawQuestions.forEach((item, index) => {
    if (
      !isRecord(item) ||
      !isText(item.id) ||
      !isText(item.question) ||
      !isText(item.reason) ||
      typeof item.blocking !== "boolean"
    ) {
      errors.push(\`Invalid clarification at index \${index}.\`);
      return;
    }

    questions.push(item as unknown as BrainClarification);
  });

  const actions: BrainAction[] = [];
  const rawActions = Array.isArray(value.actions)
    ? value.actions
    : [];

  if (rawActions.length > 50) {
    errors.push("Maximum 50 actions allowed per task.");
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
      errors.push(\`Invalid action at index \${index}.\`);
      return;
    }

    actions.push(item as unknown as BrainAction);
  });

  if (!isTextArray(value.assumptions)) {
    errors.push("Invalid assumptions.");
  }

  if (!isTextArray(value.uncertainties)) {
    errors.push("Invalid uncertainties.");
  }

  const uniqueIds = (ids: string[]) =>
    new Set(ids).size === ids.length;

  if (!uniqueIds(actions.map((item) => item.id))) {
    errors.push("Action IDs must be unique.");
  }

  if (!uniqueIds(entities.map((item) => item.id))) {
    errors.push("Entity IDs must be unique.");
  }

  if (!uniqueIds(questions.map((item) => item.id))) {
    errors.push("Clarification IDs must be unique.");
  }

  validateActionDependencies(actions, errors);

  if (
    value.decision === "ready" &&
    questions.some((item) => item.blocking)
  ) {
    errors.push("Ready task cannot have blocking questions.");
  }

  if (
    value.decision === "needs_clarification" &&
    questions.length === 0
  ) {
    errors.push("Clarification question is required.");
  }

  if (value.decision === "ready" && actions.length === 0) {
    errors.push("Ready task must contain at least one action.");
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    data: value as unknown as BrainResult,
  };
}

