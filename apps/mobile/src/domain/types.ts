export type Page = "projects" | "sessions" | "me";

export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export type ModelOption = {
  provider: string;
  id: string;
  contextWindow: number;
  reasoning: boolean;
};

export type ModelRef = string;

export type AgentOption = { id: string; name: string };

export type User = { id: number; username: string; role: string };

export type Host = {
  id: string;
  displayName: string;
  hostname: string;
  os: string;
  arch: string;
  online: boolean;
};

export type Project = {
  id: string;
  name: string;
  directory: string;
  createdAt: string;
  sessionCount: number;
  runningCount: number;
  hostId?: string;
};

export type Session = {
  id: string;
  projectId: string;
  directory: string;
  createdAt: string;
  running: boolean;
  attached: boolean;
  exitCode?: number;
  hostId?: string;
  model?: ModelRef;
  thinkingLevel?: ThinkingLevel;
  archivedAt?: string;
  messageCount?: number;
  title?: string;
  agentId?: string;
};

export type PromptImage = { uri: string; data: string; mimeType: string };

export type MessageRole = "user" | "assistant" | "tool" | "system";

export type ToolCallStatus = "pending" | "in_progress" | "completed" | "failed" | "cancelled";

export type ToolCall = {
  toolCallId: string;
  toolName: string;
  input: Record<string, unknown>;
  status?: ToolCallStatus;
};

export type AcpClientRequest = {
  id: string | number;
  method: "session/request_permission" | "elicitation/create";
  params: Record<string, unknown>;
  hostId: string;
  sessionId: string;
};

export type ToolResult = {
  toolCallId: string;
  toolName?: string;
  text: string;
  isError?: boolean;
};

export type ChatMessage = {
  id: string;
  role: MessageRole;
  text: string;
  images?: string[];
  reasoning?: string;
  toolCalls?: ToolCall[];
  toolResults?: ToolResult[];
  // 流式回复所属的 prompt 请求 id；用于 followUp 队列时区分不同回复，
  // 避免相邻两条 assistant 回复被错误合并。历史消息无此字段。
  promptId?: string;
  // 本条用户消息是 Lay 触发的首条，已附带渲染约定（用于 UI 特殊标识）。
  injectedConventions?: boolean;
};
