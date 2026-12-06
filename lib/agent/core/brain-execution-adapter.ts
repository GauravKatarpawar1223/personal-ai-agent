import type { ExecutionMode, ToolExecutionResult } from "./types";
import type { BrainPlannedStep } from "./brain-planner";

/**
 * Common contract for every execution system.
 *
 * The Brain describes WHAT needs to happen.
 * An execution adapter decides HOW it can happen.
 *
 * Adapters can be API, browser, Android or local systems.
 */

export interface ExecutionAdapterContext {
  userId: string;
  taskId: string;
  requestId: string;
}

export interface ExecutionAdapterAvailability {
  available: boolean;
  reason?: string;
}

export interface ExecutionVerificationResult {
  verified: boolean;
  message: string;
  evidence?: unknown;
}

export interface ExecutionAdapter {
  /** Unique adapter identifier, e.g. browser.playwright */
  id: string;

  /** Execution environment supported by this adapter. */
  mode: ExecutionMode;

  /** Higher priority adapters are evaluated first. */
  priority: number;

  /**
   * Determines whether this adapter can attempt
   * the requested task.
   *
   * This must not execute the task.
   */
  canHandle(step: BrainPlannedStep): boolean;

  /**
   * Checks whether the adapter is currently usable.
   * For example: browser session available or Android
   * device connected.
   */
  checkAvailability(
    context: ExecutionAdapterContext
  ): Promise<ExecutionAdapterAvailability>;

  /**
   * Executes the planned task.
   *
   * This method must never bypass the application's
   * permission and approval gate.
   */
  execute(
    step: BrainPlannedStep,
    context: ExecutionAdapterContext
  ): Promise<ToolExecutionResult>;

  /**
   * Independently checks whether the expected outcome
   * actually happened.
   */
  verify(
    step: BrainPlannedStep,
    executionResult: ToolExecutionResult,
    context: ExecutionAdapterContext
  ): Promise<ExecutionVerificationResult>;
}
