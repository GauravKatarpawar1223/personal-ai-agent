import type {
  BrainTaskStep,
} from "./brain-task-graph";

import type {
  TrustedOperation,
} from "./brain-capability-resolver";

/**
 * A trusted, normalized request prepared for execution.
 * Raw model-generated parameters must never be used here.
 */
export interface BrainExecutionRequest {
  executionId: string;
  idempotencyKey: string;
  userId: string;
  taskId: string;
  originalGoal: string;
  step: BrainTaskStep;
  operation: TrustedOperation;
  validatedInput: Record<string, unknown>;
}

/**
 * Result reported by the execution adapter.
 * This is not proof of successful completion.
 */
export type BrainExecutionOutcome =
  | {
      status: "succeeded";
      adapterId: string;
      operationId: string;
      externalReference?: string;
      output?: Record<string, unknown>;
    }
  | {
      status: "failed";
      adapterId: string;
      operationId: string;
      errorCode: string;
      message: string;
      retryable: boolean;
    }
  | {
      status: "needs_information";
      adapterId: string;
      operationId: string;
      missingInformation: string[];
    }
  | {
      status: "uncertain";
      adapterId: string;
      operationId: string;
      message: string;
    };

/**
 * Independent verification request.
 * The verifier must inspect the real target state,
 * not simply trust the execution outcome.
 */
export interface BrainVerificationRequest {
  execution: BrainExecutionRequest;
  outcome: BrainExecutionOutcome;
  expectedOutcome: string;
  completionCriteria: string[];
}

/**
 * Verification is a separate step from execution.
 */
export type BrainVerificationResult =
  | {
      status: "verified";
      verifiedAt: string;
      evidence: string[];
    }
  | {
      status: "not_verified";
      reason: string;
      retryable: boolean;
    }
  | {
      status: "verification_unavailable";
      reason: string;
    }
  | {
      status: "conflict";
      reason: string;
    };

/**
 * Final state after execution and verification.
 * An adapter reporting success alone is insufficient.
 */
export type BrainStepExecutionResult =
  | {
      status: "completed";
      execution: BrainExecutionOutcome;
      verification: Extract<
        BrainVerificationResult,
        { status: "verified" }
      >;
    }
  | {
      status: "failed";
      execution: BrainExecutionOutcome;
      reason: string;
    }
  | {
      status: "needs_information";
      execution: BrainExecutionOutcome;
    }
  | {
      status: "uncertain";
      execution: BrainExecutionOutcome;
      verification: BrainVerificationResult;
      reason: string;
    };
