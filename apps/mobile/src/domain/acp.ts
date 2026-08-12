// ACP (Agent Client Protocol) 客户端侧：构建 ACP JSON-RPC 请求，并解析 session/update 通知。
// 与 lay-connector 的 ACP agent 侧配合，承载会话对话（prompt / 流式 / 取消）。

import type { AcpClientRequest, ChatMessage, ToolCallStatus } from "./types";

export type AcpContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType?: string };

export type AcpUpdate =
  | { sessionUpdate: "agent_message_chunk"; messageId?: string; text: string }
  | { sessionUpdate: "agent_thought_chunk"; messageId?: string; text: string }
  | {
      sessionUpdate: "tool_call" | "tool_call_update";
      messageId?: string;
      toolCallId: string;
      title?: string;
      kind?: string;
      status?: ToolCallStatus;
      input?: Record<string, unknown>;
      output?: string;
      rawInput?: unknown;
      rawOutput?: unknown;
      content?: unknown[];
      isError?: boolean;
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
  return acpRequest(id, "initialize", {
    protocolVersion: 1,
    clientCapabilities: {
      fs: { readTextFile: true },
      elicitation: { form: {} },
      _meta: { "terminal_output": true },
    },
  });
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
  // ACP 标准：value_id 类型的 config option 请求只需 { sessionId, configId, value }，
  // 不带 type 字段（带 type 会被严格 schema 校验拒绝，导致 claude/codex 无法切换）。
  return acpRequest(id, "session/set_config_option", {
    sessionId,
    configId,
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

export function acpReadTextFile(id: string | number, path: string, sessionId: string): string {
  return acpRequest(id, "fs/read_text_file", { path, sessionId });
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
  const legacyContent =
    update?.content && typeof update.content === "object" && !Array.isArray(update.content)
      ? (update.content as Record<string, unknown>)
      : {};
  const source = { ...legacyContent, ...update } as Record<string, unknown>;
  const messageId = typeof update?.messageId === "string" ? update.messageId : undefined;
  switch (sessionUpdate) {
    case "agent_message_chunk":
      return {
        sessionId: String(params.sessionId ?? ""),
        update: { sessionUpdate, messageId, text: String(legacyContent.text ?? "") },
      };
    case "agent_thought_chunk":
      return {
        sessionId: String(params.sessionId ?? ""),
        update: { sessionUpdate, messageId, text: String(legacyContent.text ?? "") },
      };
    case "user_message_chunk":
      return {
        sessionId: String(params.sessionId ?? ""),
        update: { sessionUpdate, messageId, text: String(legacyContent.text ?? "") },
      };
    case "tool_call":
    case "tool_call_update": {
      const input = source.rawInput ?? source.input;
      const output =
        source.rawOutput ??
        source.output ??
        terminalOutputText(source._meta) ??
        toolContentText(source.content);
      return {
        sessionId: String(params.sessionId ?? ""),
        update: {
          sessionUpdate,
          messageId,
          toolCallId: String(source.toolCallId ?? ""),
          title: typeof source.title === "string" ? source.title : undefined,
          kind: typeof source.kind === "string" ? source.kind : undefined,
          status: normalizeToolStatus(source.status),
          input:
            typeof input === "object" && input !== null && !Array.isArray(input)
              ? (input as Record<string, unknown>)
              : undefined,
          output: typeof output === "string" ? output : output == null ? undefined : JSON.stringify(output),
          rawInput: source.rawInput,
          rawOutput: source.rawOutput,
          content: Array.isArray(source.content) ? source.content : undefined,
          isError: source.isError === true || source.status === "failed",
        },
      };
    }
    case "config_option_update":
      return {
        sessionId: String(params.sessionId ?? ""),
        update: {
          sessionUpdate,
          configId: String(update?.configId ?? ""),
          value: String(update?.value ?? ""),
        },
      };
    case "session/request_permission":
    case "elicitation/create":
      return null;
    default:
      return null;
  }
}

function toolContentText(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const text = value
    .flatMap((part) => {
      if (!part || typeof part !== "object") return [];
      const record = part as Record<string, unknown>;
      if (typeof record.text === "string") return [record.text];
      const nested = record.content;
      if (record.type === "content" && nested && typeof nested === "object") {
        const text = (nested as Record<string, unknown>).text;
        return typeof text === "string" ? [text] : [];
      }
      return [];
    })
    .join("");
  return text || undefined;
}

/** 从 _meta.terminal_output.data 提取终端工具输出（pi-acp 的 bash 工具）。 */
function terminalOutputText(meta: unknown): string | undefined {
  if (!meta || typeof meta !== "object") return undefined;
  const record = meta as Record<string, unknown>;
  const output = record.terminal_output;
  if (!output || typeof output !== "object") return undefined;
  const data = (output as Record<string, unknown>).data;
  return typeof data === "string" ? data : undefined;
}

function normalizeToolStatus(value: unknown): ToolCallStatus | undefined {
  switch (value) {
    case "pending":
    case "in_progress":
    case "completed":
    case "failed":
    case "cancelled":
      return value;
    default:
      return undefined;
  }
}

export function parseAcpClientRequest(data: string, hostId: string): AcpClientRequest | null {
  try {
    const msg = JSON.parse(data) as Record<string, unknown>;
    if (typeof msg.method !== "string" || (typeof msg.id !== "string" && typeof msg.id !== "number")) return null;
    if (msg.method !== "session/request_permission" && msg.method !== "elicitation/create") return null;
    const params = msg.params && typeof msg.params === "object" ? (msg.params as Record<string, unknown>) : {};
    return {
      id: msg.id,
      method: msg.method,
      params,
      hostId,
      sessionId: String(params.sessionId ?? ""),
    };
  } catch {
    return null;
  }
}

export function acpResponse(id: string | number, result: unknown): string {
  return JSON.stringify({ jsonrpc: "2.0", id, result });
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

export type AcpConfigOption = {
  id: string;
  name: string;
  currentValue: string;
  options: { value: string; name?: string }[];
};

/**
 * 解析 session/load 响应中的 configOptions，映射为移动端可渲染的设置项。
 * 通用：不假设 id（model / thinkingLevel / thought_level / effort / mode / agent ...），
 * 原样返回列表，由 UI 动态渲染，从而覆盖 Pi / Claude / Codex 等不同 agent。
 */
export function parseConfigOptions(result: Record<string, unknown>): {
  modelRef: string;
  items: AcpConfigOption[];
} | null {
  if (!Array.isArray(result.configOptions)) return null;
  const options = result.configOptions as Record<string, unknown>[];
  let modelRef = "";
  const items: AcpConfigOption[] = [];
  for (const opt of options) {
    const id = String(opt.id ?? "");
    const name = String(opt.name ?? id);
    const currentValue = String(opt.currentValue ?? "");
    const opts = Array.isArray(opt.options) ? (opt.options as Record<string, unknown>[]) : [];
    if (id === "model") modelRef = currentValue;
    items.push({
      id,
      name,
      currentValue,
      options: opts.map((o) => ({
        value: String(o.value ?? ""),
        name: typeof o.name === "string" ? o.name : undefined,
      })),
    });
  }
  return { modelRef, items };
}

export const acpEncode = encode;

export type AcpMessageIdSource = () => string;

// 把一条 session/update 合并进消息列表（历史恢复与流式共用）。
// 消息 id 由调用方提供（会话级递增，历史/流式一致），
// 消息分组靠“最后一条消息”状态机（与 Zed 一致），不依赖 ACP 的 messageId。
export function acpHistoryMerge(
  history: ChatMessage[],
  update: AcpUpdate,
  nextId: AcpMessageIdSource,
  promptId?: string,
): ChatMessage[] {
  if (update.sessionUpdate === "config_option_update") return history;
  const su = update.sessionUpdate;
  const last = history[history.length - 1];

  // 工具调用：挂到当前 assistant 消息（有则更新，无则新起一条 assistant 消息）。
  if (su === "tool_call" || su === "tool_call_update") {
    const existingCall = last?.toolCalls?.find((call) => call.toolCallId === update.toolCallId);
    const toolCall = {
      toolCallId: update.toolCallId,
      toolName: update.title || existingCall?.toolName || "tool",
      input: update.input ?? existingCall?.input ?? {},
      status: update.status ?? existingCall?.status,
    };
    // tool 只挂到属于同一 prompt 的 assistant 消息（followUp 队列时区分不同回复）。
    if (last?.role === "assistant" && (promptId === undefined || last.promptId === promptId)) {
      const toolCalls = existingCall
        ? (last.toolCalls || []).map((call) =>
            call.toolCallId === update.toolCallId ? toolCall : call,
          )
        : [...(last.toolCalls || []), toolCall];
      if (update.output === undefined) {
        return [...history.slice(0, -1), { ...last, toolCalls }];
      }
      const result = {
        toolCallId: update.toolCallId,
        toolName: update.title || existingCall?.toolName,
        text: update.output,
        isError: update.isError,
      };
      const hasResult = last.toolResults?.some((item) => item.toolCallId === update.toolCallId);
      return [
        ...history.slice(0, -1),
        {
          ...last,
          toolCalls,
          toolResults: hasResult
            ? (last.toolResults || []).map((item) =>
                item.toolCallId === update.toolCallId ? result : item,
              )
            : [...(last.toolResults || []), result],
        },
      ];
    }
    const fresh: ChatMessage = {
      id: nextId(),
      role: "assistant",
      text: "",
      toolCalls: [toolCall],
      toolResults: update.output !== undefined
        ? [{ toolCallId: update.toolCallId, toolName: update.title, text: update.output, isError: update.isError }]
        : undefined,
    };
    return [...history, fresh];
  }

  // 文本/思考：
  // - user 消息每次独立成消息（followUp 多条用户消息不合并）；
  // - assistant 消息要求 promptId 相同才合并（同一条回复的多个 chunk），
  //   不同 prompt（followUp 队列的不同回复）不合并。
  const isUser = su === "user_message_chunk";
  const isThought = su === "agent_thought_chunk";
  let text = (update as { text?: string }).text ?? "";
  // agent 回显用户消息时可能包含注入的约定前缀；剥离出来作为独立 system 气泡，
  // 避免约定文本污染用户消息展示。
  let conventionText: string | undefined;
  if (isUser && text.startsWith("[Lay 客户端渲染约定]")) {
    const idx = text.indexOf("\n\n");
    if (idx > 0) {
      conventionText = text.slice(0, idx).trim();
      text = text.slice(idx + 2).trim();
    }
  }
  const canMerge =
    !isUser &&
    last !== undefined &&
    last.role === "assistant" &&
    (promptId === undefined || last.promptId === promptId);
  if (canMerge) {
    if (isThought) {
      return [...history.slice(0, -1), { ...last, reasoning: (last.reasoning || "") + text }];
    }
    return [...history.slice(0, -1), { ...last, text: last.text + text }];
  }
  const result: ChatMessage[] = [...history];
  if (isUser && conventionText) {
    result.push({
      id: `${nextId()}:conv`,
      role: "system",
      text: conventionText,
    });
  }
  result.push({
    id: nextId(),
    role: isUser ? "user" : "assistant",
    text: isThought ? "" : text,
    reasoning: isThought ? text : undefined,
    promptId: isUser ? undefined : promptId,
  });
  return result;
}
