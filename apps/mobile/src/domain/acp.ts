// ACP (Agent Client Protocol) 客户端侧：构建 ACP JSON-RPC 请求，并解析 session/update 通知。
// 与 lay-connector 的 ACP agent 侧配合，承载会话对话（prompt / 流式 / 取消）。

import type { ChatMessage } from "./types";

export type AcpContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType?: string };

export type AcpUpdate =
  | { sessionUpdate: "agent_message_chunk"; messageId?: string; text: string }
  | { sessionUpdate: "agent_thought_chunk"; messageId?: string; text: string }
  | {
      sessionUpdate: "tool_call";
      messageId?: string;
      toolCallId: string;
      title?: string;
      status?: string;
    }
  | { sessionUpdate: "user_message_chunk"; messageId?: string; text: string }
  | { sessionUpdate: "config_option_update"; configId: string; value: string };

function encode(params: unknown): string {
  return JSON.stringify(params);
}

/** 构造一个 ACP 请求（jsonrpc 2.0，带 id）。 */
export function acpRequest(id: string | number, method: string, params?: unknown): string {
  const msg: Record<string, unknown> = { jsonrpc: "2.0", id, method };
  if (params !== undefined) msg.params = params;
  return JSON.stringify(msg);
}

/** 构造一个 ACP 通知（无 id，不需要响应）。 */
export function acpNotification(method: string, params: unknown): string {
  return JSON.stringify({ jsonrpc: "2.0", method, params });
}

export function acpInitialize(id: string | number): string {
  return acpRequest(id, "initialize", { clientCapabilities: {} });
}

export function acpSessionNew(id: string | number, cwd: string): string {
  return acpRequest(id, "session/new", { cwd });
}

export function acpSessionLoad(id: string | number, sessionId: string): string {
  return acpRequest(id, "session/load", { sessionId });
}

export function acpSetConfigOption(
  id: string | number,
  sessionId: string,
  configId: string,
  value: string,
): string {
  return acpRequest(id, "session/set_config_option", {
    sessionId,
    configId,
    type: "value_id",
    value,
  });
}

export function acpSessionClose(id: string | number, sessionId: string): string {
  return acpRequest(id, "session/close", { sessionId });
}

export function acpPrompt(
  id: string | number,
  sessionId: string,
  prompt: AcpContentBlock[],
): string {
  return acpRequest(id, "session/prompt", { sessionId, prompt });
}

export function acpCancel(sessionId: string): string {
  return acpNotification("session/cancel", { sessionId });
}

export function acpReadTextFile(id: string | number, uri: string, sessionId: string): string {
  return acpRequest(id, "fs/read_text_file", { uri, sessionId });
}

/** 解析一行 ACP JSON-RPC 消息，识别 session/update 通知。 */
export function parseAcpSessionUpdate(
  data: string,
): { sessionId: string; update: AcpUpdate } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const msg = parsed as Record<string, unknown>;
  if (msg.method !== "session/update") return null;
  const params = msg.params as Record<string, unknown> | undefined;
  if (!params || typeof params !== "object") return null;
  const update = params.update as Record<string, unknown> | undefined;
  const sessionUpdate = update?.sessionUpdate;
  const content = (update?.content ?? {}) as Record<string, unknown>;
  const messageId = typeof update?.messageId === "string" ? update.messageId : undefined;
  switch (sessionUpdate) {
    case "agent_message_chunk":
      return {
        sessionId: String(params.sessionId ?? ""),
        update: { sessionUpdate, messageId, text: String(content.text ?? "") },
      };
    case "agent_thought_chunk":
      return {
        sessionId: String(params.sessionId ?? ""),
        update: { sessionUpdate, messageId, text: String(content.text ?? "") },
      };
    case "user_message_chunk":
      return {
        sessionId: String(params.sessionId ?? ""),
        update: { sessionUpdate, messageId, text: String(content.text ?? "") },
      };
    case "tool_call":
      return {
        sessionId: String(params.sessionId ?? ""),
        update: {
          sessionUpdate,
          messageId,
          toolCallId: String(update?.toolCallId ?? content.toolCallId ?? ""),
          title: typeof content.title === "string" ? content.title : undefined,
          status: typeof content.status === "string" ? content.status : undefined,
        },
      };
    case "config_option_update":
      return {
        sessionId: String(params.sessionId ?? ""),
        update: {
          sessionUpdate,
          configId: String(update?.configId ?? ""),
          value: String(update?.value ?? ""),
        },
      };
    default:
      return null;
  }
}

/** 解析 session/prompt 的响应（结束一轮）。 */
export function parseAcpPromptResponse(
  data: string,
): { id: unknown; stopReason: string } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const msg = parsed as Record<string, unknown>;
  if (msg.method !== undefined) return null; // 请求/通知，不是响应
  const result = msg.result as Record<string, unknown> | undefined;
  if (!result || typeof result.stopReason !== "string") return null;
  return { id: msg.id, stopReason: result.stopReason };
}

/** 解析 initialize / session/new 等普通响应，返回 id 与 result。 */
export function parseAcpResult(
  data: string,
): { id: unknown; result: Record<string, unknown> } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const msg = parsed as Record<string, unknown>;
  if (msg.method !== undefined || msg.result === undefined) return null;
  const result = msg.result as Record<string, unknown>;
  return { id: msg.id, result };
}

/** 解析 session/load 响应中的 configOptions，映射为移动端模型/思考强度选择器状态。 */
export function parseConfigOptions(result: Record<string, unknown>): {
  models: { provider: string; id: string; contextWindow: number; reasoning: boolean }[];
  modelRef: string;
  levels: string[];
  level: string;
} | null {
  if (!Array.isArray(result.configOptions)) return null;
  const options = result.configOptions as Record<string, unknown>[];
  let models: { provider: string; id: string; contextWindow: number; reasoning: boolean }[] = [];
  let modelRef = "";
  let levels: string[] = [];
  let level = "";
  for (const opt of options) {
    const id = String(opt.id ?? "");
    const currentValue = String(opt.currentValue ?? "");
    const opts = Array.isArray(opt.options) ? (opt.options as Record<string, unknown>[]) : [];
    if (id === "model") {
      modelRef = currentValue;
      models = opts.map((o) => {
        const value = String(o.value ?? "");
        const sep = value.indexOf("/");
        return {
          provider: sep > 0 ? value.slice(0, sep) : value,
          id: sep > 0 ? value.slice(sep + 1) : value,
          contextWindow: 0,
          reasoning: false,
        };
      });
    }
    if (id === "thinkingLevel") {
      level = currentValue;
      levels = opts.map((o) => String(o.value ?? ""));
    }
  }
  return { models, modelRef, levels, level };
}

export const acpEncode = encode;

/** 把一条 session/update 合并进历史消息列表（按 messageId 分组）。 */
export function acpHistoryMerge(history: ChatMessage[], update: AcpUpdate): ChatMessage[] {
  if (update.sessionUpdate === "config_option_update") return history;
  const id = update.messageId || "msg";
  const idx = history.findIndex((m) => m.id === id);
  const fresh: ChatMessage = {
    id,
    role: update.sessionUpdate === "user_message_chunk" ? "user" : "assistant",
    text: "",
  };
  if (idx < 0) {
    if (update.sessionUpdate === "user_message_chunk" || update.sessionUpdate === "agent_message_chunk") {
      fresh.text = update.text;
    } else if (update.sessionUpdate === "agent_thought_chunk") {
      fresh.reasoning = update.text;
    } else if (update.sessionUpdate === "tool_call") {
      fresh.toolCalls = [
        { toolCallId: update.toolCallId, toolName: update.title ?? "tool", input: {} },
      ];
    }
    return [...history, fresh];
  }
  return history.map((m) => {
    if (m.id !== id) return m;
    if (update.sessionUpdate === "user_message_chunk" || update.sessionUpdate === "agent_message_chunk") {
      return { ...m, text: m.text + update.text };
    }
    if (update.sessionUpdate === "agent_thought_chunk") {
      return { ...m, reasoning: (m.reasoning || "") + update.text };
    }
    if (update.sessionUpdate === "tool_call") {
      return {
        ...m,
        toolCalls: [
          ...(m.toolCalls || []),
          { toolCallId: update.toolCallId, toolName: update.title ?? "tool", input: {} },
        ],
      };
    }
    return m;
  });
}
