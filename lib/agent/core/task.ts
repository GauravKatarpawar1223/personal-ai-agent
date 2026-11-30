
import type { AgentTask, TaskStatus } from "./types";

export function createAgentTask(
  userId: string,
  input: string
): AgentTask {
  return {
    id: crypto.randomUUID(),
    userId,
    input: input.trim(),
    status: "understanding",
    createdAt: new Date().toISOString(),
  };
}

export function updateTaskStatus(
  task: AgentTask,
  status: TaskStatus
): AgentTask {
  return {
    ...task,
    status,
  };
}
