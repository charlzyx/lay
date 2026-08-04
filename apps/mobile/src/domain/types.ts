export type Page = "projects" | "sessions" | "me";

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
};

export type PromptImage = { uri: string; data: string; mimeType: string };

export type MessageRole = "user" | "assistant" | "tool" | "system";

export type ChatMessage = {
  id: string;
  role: MessageRole;
  text: string;
  images?: string[];
  reasoning?: string;
};
