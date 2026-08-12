import { createMessageId } from "./id";
import { parseHistory, reconcileHistory } from "./history";
import { errorMessage, type InboundMessage, type OutboundMessage } from "./protocol";
import type { AssistantMessageLike, ToolResultLike } from "./protocol";
import type { AppState, StateUpdate } from "./state";
import type { Project, Session, ToolCall } from "./types";

export type TunnelCmd = { type: "send"; hostId: string; msg: OutboundMessage };
export type InboundEffect = { updates: StateUpdate[]; tunnelCmds: TunnelCmd[] };

export function handleInbound(msg: InboundMessage, hostId: string): InboundEffect {
  const updates: StateUpdate[] = [];
  const tunnelCmds: TunnelCmd[] = [];
  const send = (message: OutboundMessage) =>
    tunnelCmds.push({ type: "send", hostId, msg: message });
  const notice = (text: string) =>
    updates.push((state) => ({ ...state, conn: { ...state.conn, notice: text } }));
  const fail = (text: string) =>
    updates.push((state) => ({ ...state, conn: { ...state.conn, notice: text, status: "错误" } }));

  if (msg.type === "bridge.ready") {
    updates.push((state) => ({
      ...state,
      hosts: {
        ...state.hosts,
        connectedIds: state.hosts.connectedIds.includes(hostId)
          ? state.hosts.connectedIds
          : [...state.hosts.connectedIds, hostId],
      },
      conn: { ...state.conn, status: "已连接", notice: "" },
    }));
    send({ type: "projects.list", id: createMessageId() });
    send({ type: "models.list", id: createMessageId() });
    return { updates, tunnelCmds };
  }

  switch (msg.type) {
    case "bridge.process_exit":
      fail(`Pi 已退出（code ${String(msg.exitCode ?? "")}），可在会话页恢复`);
      break;
    case "bridge.error":
      fail(errorMessage(msg));
      break;
    case "response":
      if (msg.command === "get_messages" && msg.success && msg.data) {
        const messages = parseHistory(msg.data.messages);
        updates.push((state) => ({
          ...state,
          chat: {
            ...state.chat,
            messages: reconcileHistory(state.chat.messages, messages),
            loadingHistory: false,
          },
        }));
      } else if (msg.success && msg.data) {
        const data = msg.data;
        if (msg.command === "get_state") {
          updates.push((state) => ({
            ...state,
            chat: {
              ...state.chat,
              model: data.model ?? state.chat.model,
              thinkingLevel: data.thinkingLevel ?? state.chat.thinkingLevel,
            },
          }));
        }
        if (msg.command === "get_available_models" && data.models) {
          updates.push((state) => ({
            ...state,
            chat: { ...state.chat, availableModels: data.models! },
          }));
        }
        if (msg.command === "get_available_thinking_levels" && data.levels) {
          updates.push((state) => ({
            ...state,
            chat: { ...state.chat, availableThinkingLevels: data.levels! },
          }));
        }
        if (msg.command === "get_session_stats" && data.contextUsage) {
          updates.push((state) => ({
            ...state,
            chat: { ...state.chat, contextUsage: data.contextUsage! },
          }));
        }
        if (msg.command === "set_model" || msg.command === "set_thinking_level") {
          notice(msg.command === "set_model" ? "模型已切换" : "思考强度已更新");
          send({ type: "get_state", id: createMessageId() });
          send({ type: "get_session_stats", id: createMessageId() });
        }
        if (msg.command === "compact") {
          updates.push((state) => ({ ...state, chat: { ...state.chat, compacting: false } }));
          notice(
            `上下文已压缩：${data.tokensBefore ?? ""} → 约 ${data.estimatedTokensAfter ?? ""} tokens`,
          );
          send({ type: "get_state", id: createMessageId() });
          send({ type: "get_session_stats", id: createMessageId() });
        }
      } else if (!msg.success) {
        if (msg.command === "compact") {
          updates.push((state) => ({ ...state, chat: { ...state.chat, compacting: false } }));
        }
        if (msg.command === "get_messages") {
          updates.push((state) => ({
            ...state,
            chat: { ...state.chat, loadingHistory: false },
          }));
        }
        fail(errorMessage(msg));
      }
      break;
    case "projects.list.result":
      updates.push((state) => {
        const existing = state.hosts.slots[hostId];
        return {
          ...state,
          hosts: {
            ...state.hosts,
            slots: {
              ...state.hosts.slots,
              [hostId]: {
                ...(existing || {
                  projects: [],
                  sessions: [],
                  directory: "",
                  models: [],
                  defaultModel: "",
                  synced: false,
                }),
                projects: msg.projects,
                synced: msg.projects.length === 0 ? true : existing?.synced ?? false,
              },
            },
          },
        };
      });
      break;
    case "project.added":
      updates.push((state) => upsertProjectInSlot(state, hostId, msg.project));
      break;
    case "project.removed":
      updates.push((state) => removeProjectFromSlot(state, hostId, msg.projectId));
      break;
    case "sessions.list.result":
      updates.push((state) => {
        const current = state.hosts.slots[hostId] || {
          projects: [],
          sessions: [],
          directory: "",
          models: [],
          defaultModel: "",
          synced: false,
        };
        const sessions = [
          ...current.sessions.filter((old) => !msg.sessions.some((next) => next.id === old.id)),
          ...msg.sessions,
        ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return {
          ...state,
          hosts: {
            ...state.hosts,
            slots: { ...state.hosts.slots, [hostId]: { ...current, sessions, synced: true } },
          },
        };
      });
      break;
    case "session.created":
    case "session.resumed":
      updates.push((state) => upsertSessionInSlot(state, hostId, msg.session));
      send({ type: "session.attach", id: createMessageId(), sessionId: msg.session.id });
      break;
    case "session.attached":
      updates.push((state) => upsertSessionInSlot(state, hostId, msg.session));
      updates.push((state) => ({
        ...state,
        hosts: {
          ...state.hosts,
          slots: {
            ...state.hosts.slots,
            [hostId]: {
              ...(state.hosts.slots[hostId] || {
                projects: [],
                sessions: [],
                directory: "",
                models: [],
                defaultModel: "",
              }),
              directory: msg.session.directory,
            },
          },
        },
        nav: { ...state.nav, chatOpen: true },
        chat: {
          ...state.chat,
          streaming: false,
          compacting: false,
          streamKey: "",
          loadingHistory: true,
          model: msg.session.model
            ? (state.hosts.slots[hostId]?.models.find(
                (item) => `${item.provider}/${item.id}` === msg.session.model,
              ) ?? null)
            : null,
          thinkingLevel: msg.session.thinkingLevel ?? null,
          availableModels: [],
          availableThinkingLevels: [],
          contextUsage: null,
        },
        conn: { ...state.conn, status: "已连接", notice: "" },
      }));
      // 历史以 ACP 拉取（session/load），不再使用 lay get_messages。
      send({ type: "get_state", id: createMessageId() });
      send({ type: "get_available_models", id: createMessageId() });
      send({ type: "get_available_thinking_levels", id: createMessageId() });
      send({ type: "get_session_stats", id: createMessageId() });
      break;
    case "agent_start":
      updates.push((state) => ({
        ...state,
        chat: { ...state.chat, streaming: true, streamKey: createMessageId() },
        conn: { ...state.conn, status: "Pi 正在回复" },
      }));
      break;
    case "message_update": {
      const delta = msg.assistantMessageEvent;
      const isText = delta?.type === "text_delta";
      const isThinking = delta?.type === "thinking_delta";
      const deltaText = isText || isThinking ? String(delta.delta ?? "") : "";
      const toolCalls = extractToolCalls(msg.message?.content);
      updates.push((state) => {
        const streamKey = state.chat.streamKey || createMessageId();
        const current = state.chat.messages.find((item) => item.id === streamKey);
        if (!current)
          return {
            ...state,
            chat: {
              ...state.chat,
              streamKey,
              messages: [
                ...state.chat.messages,
                {
                  id: streamKey,
                  role: "assistant",
                  text: isText ? deltaText : "",
                  reasoning: isThinking ? deltaText : undefined,
                  toolCalls: toolCalls.length ? toolCalls : undefined,
                },
              ],
            },
          };
        return {
          ...state,
          chat: {
            ...state.chat,
            streamKey,
            messages: state.chat.messages.map((item) =>
              item.id !== streamKey
                ? item
                : {
                    ...item,
                    text: isText ? item.text + deltaText : item.text,
                    reasoning: isThinking ? (item.reasoning || "") + deltaText : item.reasoning,
                    toolCalls: toolCalls.length ? toolCalls : item.toolCalls,
                  },
            ),
          },
        };
      });
      break;
    }
    case "turn_end":
      if (msg.toolResults?.length) {
        const results = msg.toolResults.map((r) => ({
          toolCallId: String(r.toolCallId ?? ""),
          toolName: typeof r.toolName === "string" ? r.toolName : undefined,
          text: extractResultText(r.content),
          isError: r.isError === true,
        }));
        updates.push((state) => {
          const streamKey = state.chat.streamKey;
          if (!streamKey) return state;
          return {
            ...state,
            chat: {
              ...state.chat,
              messages: state.chat.messages.map((item) =>
                item.id === streamKey && item.role === "assistant"
                  ? { ...item, toolResults: [...(item.toolResults || []), ...results] }
                  : item,
              ),
            },
          };
        });
      }
      break;
    case "agent_settled":
      updates.push((state) => ({
        ...state,
        chat: { ...state.chat, streaming: false, streamKey: "", queuedSteering: [], queuedFollowUp: [] },
        conn: { ...state.conn, status: "已连接" },
      }));
      send({ type: "get_messages", id: "history" });
      send({ type: "get_session_stats", id: createMessageId() });
      break;
    case "queue_update":
      updates.push((state) => ({
        ...state,
        chat: {
          ...state.chat,
          queuedSteering: Array.isArray(msg.steering) ? msg.steering.map(String) : [],
          queuedFollowUp: Array.isArray(msg.followUp) ? msg.followUp.map(String) : [],
        },
      }));
      break;
    case "models.list.result":
      updates.push((state) => ({
        ...state,
        hosts: {
          ...state.hosts,
          slots: {
            ...state.hosts.slots,
            [hostId]: {
              ...(state.hosts.slots[hostId] || {
                projects: [],
                sessions: [],
                directory: "",
                models: [],
                defaultModel: "",
              }),
              models: msg.models,
              defaultModel: msg.defaultModel,
            },
          },
        },
      }));
      break;
    case "session.archived":
    case "session.unarchived":
      notice(msg.type === "session.archived" ? "会话已归档" : "会话已取消归档");
      send({ type: "projects.list", id: createMessageId() });
      send({ type: "sessions.list", id: createMessageId(), projectId: msg.session.projectId });
      break;
    case "session.stopped":
      notice("会话已停止，可随时恢复");
      send({ type: "projects.list", id: createMessageId() });
      send({ type: "sessions.list", id: createMessageId(), projectId: msg.projectId });
      break;
    case "session.deleted":
      notice("会话已删除");
      updates.push((state) => {
        const current = state.hosts.slots[hostId];
        if (!current) return state;
        return {
          ...state,
          hosts: {
            ...state.hosts,
            slots: {
              ...state.hosts.slots,
              [hostId]: {
                ...current,
                sessions: current.sessions.filter((item) => item.id !== msg.sessionId),
              },
            },
          },
        };
      });
      break;
  }
  return { updates, tunnelCmds };
}

function upsertSessionInSlot(state: AppState, hostId: string, session: Session): AppState {
  const current = state.hosts.slots[hostId] || {
    projects: [],
    sessions: [],
    directory: "",
    models: [],
    defaultModel: "",
  };
  const sessions = [...current.sessions.filter((old) => old.id !== session.id), session].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt),
  );
  return {
    ...state,
    hosts: {
      ...state.hosts,
      slots: { ...state.hosts.slots, [hostId]: { ...current, sessions } },
    },
  };
}

function upsertProjectInSlot(state: AppState, hostId: string, project: Project): AppState {
  const current = state.hosts.slots[hostId] || {
    projects: [],
    sessions: [],
    directory: "",
    models: [],
    defaultModel: "",
  };
  const projects = [...current.projects.filter((old) => old.id !== project.id), project].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt),
  );
  return {
    ...state,
    hosts: {
      ...state.hosts,
      slots: { ...state.hosts.slots, [hostId]: { ...current, projects } },
    },
  };
}

function removeProjectFromSlot(state: AppState, hostId: string, projectId: string): AppState {
  const current = state.hosts.slots[hostId];
  if (!current) return state;
  return {
    ...state,
    hosts: {
      ...state.hosts,
      slots: {
        ...state.hosts.slots,
        [hostId]: { ...current, projects: current.projects.filter((p) => p.id !== projectId) },
      },
    },
  };
}

function extractToolCalls(content: AssistantMessageLike["content"] | undefined): ToolCall[] {
  if (!content) return [];
  const calls: ToolCall[] = [];
  for (const part of content) {
    if (part?.type === "toolCall" && typeof part.toolCallId === "string" && typeof part.toolName === "string") {
      calls.push({
        toolCallId: part.toolCallId,
        toolName: part.toolName,
        input: (part.input && typeof part.input === "object" ? part.input : {}) as Record<string, unknown>,
      });
    }
  }
  return calls;
}

function extractResultText(content: ToolResultLike["content"] | undefined): string {
  if (!content) return "";
  return content
    .filter((p): p is { type: string; text?: unknown } => p?.type === "text")
    .map((p) => String(p.text ?? ""))
    .join("\n");
}
