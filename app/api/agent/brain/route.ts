import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  createConversation,
  getConversation,
  insertMessage,
  listMessages,
} from "@/lib/data/conversations";
import { logActivity } from "@/lib/data/activity";
import { brainModelAdapter } from "@/lib/agent/core/brain-model-adapter";
import { runUniversalBrain } from "@/lib/agent/core/brain-universal-engine";
import { createBrainGraphPlan } from "@/lib/agent/core/brain-task-graph-planner";

export const runtime = "nodejs";
export const maxDuration = 60;

interface BrainRequestBody {
  conversationId?: string;
  message?: string;
}

function buildAssistantReply(result: {
  decision: "ready" | "needs_clarification";
  primaryIntent: {
    description: string;
  };
  clarificationQuestions: Array<{
    question: string;
    reason: string;
    blocking: boolean;
  }>;
  taskGraph: {
    summary: string;
    steps: Array<{
      id: string;
      goal: string;
      description: string;
      expectedOutcome: string;
      dependsOn: string[];
    }>;
  } | null;
}): string {
  if (result.decision === "needs_clarification") {
    const questions = result.clarificationQuestions
      .filter((item) => item.blocking)
      .map((item, index) => `${index + 1}. ${item.question}`)
      .join("\n");

    return [
      "I understood your request, but need one clarification before planning.",
      "",
      questions || "Please provide the missing information.",
      "",
      "No external action has been performed.",
    ].join("\n");
  }

  const graph = result.taskGraph;

  if (!graph) {
    return "I understood your request, but could not create a valid task plan. Please try again.";
  }

  const steps = graph.steps
    .map((step, index) => {
      const dependencyText =
        step.dependsOn.length > 0
          ? ` (After: ${step.dependsOn.join(", ")})`
          : "";

      return `${index + 1}. ${step.goal}${dependencyText}\n   ${step.description}\n   Expected: ${step.expectedOutcome}`;
    })
    .join("\n\n");

  return [
    "I understood your goal.",
    "",
    `Intent: ${result.primaryIntent.description}`,
    "",
    `Plan: ${graph.summary}`,
    "",
    "TASK PLAN",
    steps || "No task steps were generated.",
    "",
    "CURRENT STATUS",
    "Understanding and planning completed.",
    "Execution has not started. No external action has been performed.",
  ].join("\n");
}

export async function POST(request: Request) {
  const supabase = await createClient();

  const { data: claimsData, error: authError } =
    await supabase.auth.getClaims();

  const userId = claimsData?.claims?.sub as string | undefined;

  if (authError || !userId) {
    return NextResponse.json(
      { error: "You're signed out. Refresh and sign in again." },
      { status: 401 },
    );
  }

  let body: BrainRequestBody;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body." },
      { status: 400 },
    );
  }

  const userMessage =
    typeof body.message === "string" ? body.message.trim() : "";

  if (!userMessage) {
    return NextResponse.json(
      { error: "Message can't be empty." },
      { status: 400 },
    );
  }

  if (userMessage.length > 10000) {
    return NextResponse.json(
      { error: "Message is too long. Keep it under 10,000 characters." },
      { status: 413 },
    );
  }

  if (!brainModelAdapter.isConfigured()) {
    return NextResponse.json(
      {
        error:
          "The AI provider isn't configured. Check GEMINI_API_KEY in Vercel environment variables.",
      },
      { status: 501 },
    );
  }

  let conversationId = body.conversationId;

  try {
    if (conversationId) {
      const existing = await getConversation(
        supabase,
        conversationId,
      );

      if (!existing) {
        return NextResponse.json(
          { error: "That conversation doesn't exist or isn't accessible." },
          { status: 404 },
        );
      }
    } else {
      const conversation = await createConversation(
        supabase,
        userId,
        userMessage.slice(0, 60),
      );

      conversationId = conversation.id;
    }

    await insertMessage(supabase, {
      conversationId,
      userId,
      role: "user",
      content: userMessage,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not save your message.",
      },
      { status: 500 },
    );
  }

  try {
    const history = await listMessages(
      supabase,
      conversationId,
      20,
    );

    const brainMessages = history
      .filter(
        (message) =>
          message.role === "user" || message.role === "agent",
      )
      .map((message) => ({
        role:
          message.role === "agent"
            ? ("assistant" as const)
            : ("user" as const),
        content: message.content,
      }));

    const brainResponse = await runUniversalBrain({
      model: brainModelAdapter,
      goal: userMessage,
      messages: brainMessages,
    });

    if (!brainResponse.success) {
      await logActivity(supabase, {
        userId,
        conversationId,
        action: `Universal Brain failed: ${brainResponse.code}`,
        tool: "Universal Brain",
        status: "failed",
      });

      return NextResponse.json(
        {
          error: brainResponse.message,
          code: brainResponse.code,
          validationErrors: brainResponse.validationErrors,
        },
        {
          status:
            brainResponse.code === "model_not_configured"
              ? 501
              : 502,
        },
      );
    }

    const result = brainResponse.result;

    // Validate and dependency-order the generic task graph.
    // This stage does not select capabilities or execute actions.
    const graphPlan =
      result.decision === "ready" && result.taskGraph
        ? createBrainGraphPlan(result.taskGraph)
        : null;

    if (
      result.decision === "ready" &&
      (!graphPlan || !graphPlan.valid)
    ) {
      await logActivity(supabase, {
        userId,
        conversationId,
        action: "Universal Brain task graph ordering failed",
        tool: "Universal Brain",
        status: "failed",
      });

      return NextResponse.json(
        {
          error: "The task graph could not be safely ordered.",
          code: "invalid_task_graph_order",
          validationErrors:
            graphPlan && !graphPlan.valid
              ? graphPlan.errors
              : ["A ready plan must include a valid task graph."],
        },
        { status: 502 },
      );
    }

    const plannedResult =
      graphPlan && graphPlan.valid
        ? {
            ...result,
            taskGraph: {
              ...graphPlan.graph,
              steps: graphPlan.orderedSteps,
            },
          }
        : result;

    const replyText = buildAssistantReply(plannedResult);

    const agentMessage = await insertMessage(supabase, {
      conversationId,
      userId,
      role: "agent",
      content: replyText,
    });

    await logActivity(supabase, {
      userId,
      conversationId,
      action:
        result.decision === "ready"
          ? "Understood the goal and generated a dependency-ordered task graph"
          : "Identified missing information and requested clarification",
      tool: "Universal Brain",
      status: "completed",
    });

    return NextResponse.json({
      conversationId,
      message: agentMessage,
      brain: {
        version: result.version,
        decision: result.decision,
        primaryIntent: result.primaryIntent,
        summary: plannedResult.taskGraph?.summary ?? null,
        steps: plannedResult.taskGraph?.steps ?? [],
        clarificationQuestions: result.clarificationQuestions,
        executionStarted: false,
      },
    });
  } catch (error) {
    await logActivity(supabase, {
      userId,
      conversationId,
      action: "Universal Brain request failed unexpectedly",
      tool: "Universal Brain",
      status: "failed",
    });

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "The Universal Brain request failed.",
      },
      { status: 500 },
    );
  }
            }
