"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChatMessage } from "@/components/agent/ChatMessage";
import { ChatInput } from "@/components/agent/ChatInput";
import { AgentAction } from "@/components/agent/AgentAction";
import { EmptyConversationState } from "@/components/agent/EmptyState";
import type { AgentActionStep, Message } from "@/lib/types";

interface ApiMessage {
  id: string;
  conversationId: string;
  role: "agent";
  content: string;
  createdAt: string;
}

interface BrainApiSuccess {
  conversationId: string;
  message: ApiMessage;
  brain: {
    version: string;
    decision: "ready" | "needs_clarification";
    primaryIntent: {
      domain: string;
      action: string;
      description: string;
    };
    summary: string | null;
    steps: Array<{
      id: string;
      goal: string;
      description: string;
      expectedOutcome: string;
      dependsOn: string[];
    }>;
    clarificationQuestions: Array<{
      id: string;
      question: string;
      reason: string;
      blocking: boolean;
    }>;
    executionStarted: false;
  };
}

interface ApiError {
  error: string;
  code?: string;
  validationErrors?: string[];
}

interface RunState {
  steps: AgentActionStep[];
}

function makeId(prefix: string) {
  return `${prefix}_${Date.now()}_${Math.random()
    .toString(36)
    .slice(2, 7)}`;
}

export function AgentWorkspace({
  initialConversationId,
  initialMessages,
}: {
  initialConversationId?: string;
  initialMessages: Message[];
}) {
  const router = useRouter();

  const [conversationId, setConversationId] =
    useState(initialConversationId);

  const [messages, setMessages] =
    useState<Message[]>(initialMessages);

  const [input, setInput] = useState("");
  const [run, setRun] = useState<RunState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setConversationId(initialConversationId);
    setMessages(initialMessages);
  }, [initialConversationId, initialMessages]);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, run, error]);

  async function sendMessage(text: string) {
    const trimmed = text.trim();

    if (!trimmed || run) return;

    setError(null);
    setInput("");

    const userMessage: Message = {
      id: makeId("msg"),
      conversationId: conversationId ?? "pending",
      role: "user",
      content: trimmed,
      createdAt: new Date().toISOString(),
    };

    setMessages((previous) => [...previous, userMessage]);

    setRun({
      steps: [
        {
          id: "understand",
          label: "Understanding your goal",
          status: "active",
        },
        {
          id: "plan",
          label: "Creating a generic task plan",
          status: "pending",
        },
        {
          id: "respond",
          label: "Preparing the response",
          status: "pending",
        },
      ],
    });

    let response: Response;

    try {
      response = await fetch("/api/agent/brain", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          conversationId,
          message: trimmed,
        }),
      });
    } catch {
      setRun(null);
      setError(
        "Couldn't reach the server. Check your connection and try again."
      );
      return;
    }

    const payload = (await response
      .json()
      .catch(() => null)) as BrainApiSuccess | ApiError | null;

    if (!response.ok || !payload || "error" in payload) {
      let message = `Something went wrong (${response.status}).`;

      if (payload && "error" in payload) {
        const details = [
          payload.error,
          payload.code ? `Code: ${payload.code}` : "",
          ...(payload.validationErrors ?? []),
        ].filter(Boolean);

        message = details.join("\n");
      }

      setRun(null);
      setError(message);
      return;
    }

    if (!conversationId) {
      setConversationId(payload.conversationId);

      router.replace(
        `/agent?c=${payload.conversationId}`,
        { scroll: false }
      );
    }

    const agentMessage: Message = {
      id: payload.message.id,
      conversationId: payload.message.conversationId,
      role: "agent",
      content: payload.message.content,
      createdAt: payload.message.createdAt,
    };

    setMessages((previous) => [...previous, agentMessage]);
    setRun(null);
  }

  const progressSteps: AgentActionStep[] = run?.steps ?? [];

  return (
    <div className="flex h-screen flex-col md:h-screen">
      <header className="border-b border-line px-4 py-3 sm:px-6">
        <p className="text-sm font-medium text-ink">
          Universal Brain workspace
        </p>
        <p className="text-xs text-ink-faint">
          Natural-language understanding and generic task planning
        </p>
      </header>

      <div ref={scrollRef} className="flex-1 overflow-y-auto">
        {messages.length === 0 && !run ? (
          <EmptyConversationState
            onSelectQuickAction={(text) => sendMessage(text)}
          />
        ) : (
          <div className="mx-auto max-w-2xl space-y-4 px-4 py-6 sm:px-6">
            {messages.map((message) => (
              <div key={message.id}>
                <ChatMessage message={message} />
              </div>
            ))}

            {run && (
              <div className="pl-9">
                <AgentAction
                  steps={progressSteps}
                  isDemo={false}
                />
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="ml-9 whitespace-pre-wrap rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600"
              >
                {error}
              </div>
            )}
          </div>
        )}
      </div>

      <ChatInput
        value={input}
        onChange={setInput}
        onSubmit={() => sendMessage(input)}
        disabled={Boolean(run)}
      />
    </div>
  );
}
