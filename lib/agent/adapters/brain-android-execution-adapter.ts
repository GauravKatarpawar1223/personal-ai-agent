import type {
  BrainTaskStep,
} from "../core/brain-task-graph";

import type {
  ExecutionMode,
  TrustedOperation,
} from "../core/brain-capability-resolver";

import type {
  BrainExecutionRequest,
  BrainExecutionOutcome,
  BrainVerificationRequest,
  BrainVerificationResult,
} from "../core/brain-execution-contract";

import type {
  BrainExecutionRuntime,
} from "../core/brain-execution-engine";

import type {
  AdapterInputValidation,
} from "../core/brain-adapter-registry";

/**
 * Android operations currently supported by the existing
 * DeviceAgentAccessibilityService.
 *
 * Do not add an operation here until the Android service
 * actually implements and verifies it.
 */
const ANDROID_OPERATION_ID = "android.execute_accessibility_plan";

const SUPPORTED_STEP_TYPES = new Set([
  "launch_app",
  "launch_app_or_url",
  "launch_app_by_label",
  "wait_for_element",
  "tap_element",
  "wait_for_search_input",
  "focus_search_input",
  "type_text",
  "submit",
  "verify_contains",
  "press_back",
]);

export type AndroidPlanStep = {
  type: string;
  text?: string;
  packageName?: string;
  timeoutMs?: number;
};

/**
 * This is the contract the future backend-to-device
 * communication layer must implement.
 *
 * The Android app must authenticate, receive the command,
 * execute it through AccessibilityService, and return
 * the real result.
 */
export interface AndroidDeviceBridge {
  isConnected(): Promise<boolean>;

  executePlan(input: {
    userId: string;
    executionId: string;
    idempotencyKey: string;
    steps: AndroidPlanStep[];
  }): Promise<{
    success: boolean;
    message: string;
  }>;

  observeScreen(userId: string): Promise<{
    packageName: string | null;
    elements: Array<{
      text?: string | null;
      contentDescription?: string | null;
      clickable: boolean;
      editable: boolean;
      visible: boolean;
    }>;
  }>;
}

/**
 * Universal Android execution adapter.
 *
 * It does not directly control Android from the server.
 * It uses an injected authenticated AndroidDeviceBridge.
 */
export class BrainAndroidExecutionAdapter
  implements BrainExecutionRuntime
{
  readonly id = "android.accessibility";
  readonly mode: ExecutionMode = "android";

  constructor(
    private readonly bridge: AndroidDeviceBridge,
  ) {}

  async isAvailable(): Promise<boolean> {
    try {
      return await this.bridge.isConnected();
    } catch {
      return false;
    }
  }

  /**
   * Discover the Android execution capability.
   */
  async discoverOperations(
    step: BrainTaskStep,
  ): Promise<TrustedOperation[]> {
    const validation = await this.validateAndNormalizeInput(
      step,
      step.parameters,
    );

    if (!validation.valid) {
      return [];
    }

    return [
      {
        adapterId: this.id,
        operationId: ANDROID_OPERATION_ID,
        mode: this.mode,
        permissionLevel: "write",
        supportsVerification: true,
      },
    ];
  }

  /**
   * Validate untrusted task parameters before execution.
   */
  async validateAndNormalizeInput(
    _step: BrainTaskStep,
    candidateInput: unknown,
  ): Promise<AdapterInputValidation> {
    if (
      typeof candidateInput !== "object" ||
      candidateInput === null ||
      Array.isArray(candidateInput)
    ) {
      return {
        valid: false,
        errors: ["Android input must be an object."],
      };
    }

    const input = candidateInput as Record<string, unknown>;
    const rawSteps = input.steps;

    if (
      !Array.isArray(rawSteps) ||
      rawSteps.length === 0 ||
      rawSteps.length > 20
    ) {
      return {
        valid: false,
        errors: [
          "Android plan must contain between 1 and 20 steps.",
        ],
      };
    }

    const steps: AndroidPlanStep[] = [];
    const errors: string[] = [];

    for (let index = 0; index < rawSteps.length; index++) {
      const raw = rawSteps[index];

      if (
        typeof raw !== "object" ||
        raw === null ||
        Array.isArray(raw)
      ) {
        errors.push(`Step ${index + 1} is invalid.`);
        continue;
      }

      const item = raw as Record<string, unknown>;

      if (
        typeof item.type !== "string" ||
        !SUPPORTED_STEP_TYPES.has(item.type)
      ) {
        errors.push(
          `Step ${index + 1} has an unsupported Android action.`,
        );
        continue;
      }

      if (
        item.text !== undefined &&
        (typeof item.text !== "string" ||
          item.text.length > 2000)
      ) {
        errors.push(`Step ${index + 1} has invalid text.`);
        continue;
      }

      if (
        item.packageName !== undefined &&
        (typeof item.packageName !== "string" ||
          item.packageName.length > 255)
      ) {
        errors.push(`Step ${index + 1} has an invalid package name.`);
        continue;
      }

      if (
        item.timeoutMs !== undefined &&
        (typeof item.timeoutMs !== "number" ||
          !Number.isInteger(item.timeoutMs) ||
          item.timeoutMs < 500 ||
          item.timeoutMs > 30000)
      ) {
        errors.push(`Step ${index + 1} has an invalid timeout.`);
        continue;
      }

      const requiresText = new Set([
        "launch_app",
        "launch_app_by_label",
        "launch_app_or_url",
        "wait_for_element",
        "tap_element",
        "type_text",
        "verify_contains",
      ]);

      if (
        requiresText.has(item.type) &&
        typeof item.text !== "string"
      ) {
        errors.push(
          `Step ${index + 1} requires text input.`,
        );
        continue;
      }

      if (
        item.type === "launch_app" &&
        typeof item.packageName !== "string"
      ) {
        errors.push(
          `Step ${index + 1} requires a package name.`,
        );
        continue;
      }

      steps.push({
        type: item.type,
        ...(typeof item.text === "string"
          ? { text: item.text }
          : {}),
        ...(typeof item.packageName === "string"
          ? { packageName: item.packageName }
          : {}),
        ...(typeof item.timeoutMs === "number"
          ? { timeoutMs: item.timeoutMs }
          : {}),
      });
    }

    if (errors.length > 0 || steps.length !== rawSteps.length) {
      return {
        valid: false,
        errors: errors.length > 0
          ? errors
          : ["Android plan validation failed."],
      };
    }

    return {
      valid: true,
      data: { steps },
    };
  }

  /**
   * Execute only through the authenticated device bridge.
   */
  async execute(
    request: BrainExecutionRequest,
  ): Promise<BrainExecutionOutcome> {
    if (
      request.operation.adapterId !== this.id ||
      request.operation.operationId !== ANDROID_OPERATION_ID
    ) {
      return {
        status: "failed",
        adapterId: this.id,
        operationId: ANDROID_OPERATION_ID,
        errorCode: "ANDROID_OPERATION_MISMATCH",
        message: "The requested Android operation is not supported.",
        retryable: false,
      };
    }

    const steps = request.validatedInput.steps as AndroidPlanStep[];

    try {
      const result = await this.bridge.executePlan({
        userId: request.userId,
        executionId: request.executionId,
        idempotencyKey: request.idempotencyKey,
        steps,
      });

      if (!result.success) {
        return {
          status: "failed",
          adapterId: this.id,
          operationId: ANDROID_OPERATION_ID,
          errorCode: "ANDROID_EXECUTION_FAILED",
          message: result.message || "Android execution failed.",
          retryable: false,
        };
      }

      return {
        status: "succeeded",
        adapterId: this.id,
        operationId: ANDROID_OPERATION_ID,
        externalReference: request.executionId,
        output: {
          message: result.message,
        },
      };
    } catch {
      // A network error does not prove the phone did not
      // execute the command. Never automatically retry here.
      return {
        status: "uncertain",
        adapterId: this.id,
        operationId: ANDROID_OPERATION_ID,
        message:
          "The Android device response was lost. Check device state before retrying.",
      };
    }
  }

  /**
   * Verify the real Android screen after execution.
   */
  async verify(
    request: BrainVerificationRequest,
  ): Promise<BrainVerificationResult> {
    try {
      const observation = await this.bridge.observeScreen(
        request.execution.userId,
      );

      const visibleText = observation.elements
        .filter((element) => element.visible)
        .flatMap((element) => [
          element.text ?? "",
          element.contentDescription ?? "",
        ])
        .join(" ")
        .toLowerCase();

      const criteria =
        request.completionCriteria.filter(
          (item) => item.trim().length > 0,
        );

      if (criteria.length === 0) {
        return {
          status: "verification_unavailable",
          reason: "No screen verification criteria were supplied.",
        };
      }

      const missing = criteria.filter(
        (criterion) =>
          !visibleText.includes(criterion.toLowerCase()),
      );

      if (missing.length > 0) {
        return {
          status: "not_verified",
          reason:
            "The current screen does not confirm all completion criteria.",
          retryable: false,
        };
      }

      return {
        status: "verified",
        verifiedAt: new Date().toISOString(),
        evidence: [
          `Observed package: ${observation.packageName ?? "unknown"}`,
          ...criteria.map(
            (criterion) => `Visible verification: ${criterion}`,
          ),
        ],
      };
    } catch {
      return {
        status: "verification_unavailable",
        reason: "Could not observe the Android screen.",
      };
    }
  }
          }
