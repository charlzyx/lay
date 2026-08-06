export type Page = "projects" | "sessions" | "me";

export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export type ModelOption = {
  provider: string;
  id: string;
  contextWindow: number;
  reasoning: boolean;
};

export type ModelRef = string;

export type ContextUsage = {
  tokens: number | null;
  contextWindow: number;
  percent: number | null;
};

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
};

export type PromptImage = { uri: string; data: string; mimeType: string };

export type MessageRole = "user" | "assistant" | "tool" | "system";

export type ToolCall = {
  toolCallId: string;
  toolName: string;
  input: Record<string, unknown>;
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
};
