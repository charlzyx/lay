import { useCallback, useMemo, useState } from "react";
import type { AppState, HostSlot, StateUpdate } from "../domain/state";
import type {
  ChatMessage,
  Host,
  ModelOption,
  Page,
  PromptImage,
  Session,
  ThinkingLevel,
  ToolCall,
  User,
} from "../domain/types";
import { createMessageId } from "../domain/id";

export type { AppState, HostSlot, StateUpdate } from "../domain/state";

const emptySlot = (): HostSlot => ({
  projects: [],
  sessions: [],
  directory: "",
  models: [],
  defaultModel: "",
  synced: false,
});

export function createInitialState(relayUrl: string): AppState {
  return {
    auth: {
      configured: false,
      locked: false,
      biometric: true,
      token: "",
      user: null,
      username: "",
      password: "",
    },
    relay: { url: relayUrl, pairingCode: "" },
    hosts: { list: [], activeId: "", connectedIds: [], slots: {} },
    nav: { page: "sessions", chatOpen: false },
    conn: { status: "未连接", notice: "" },
    session: {
      expandedProject: "",
      projectName: "",
      projectDirectory: "",
      deviceFilter: "",
      projectFilter: "",
      creatingProjectId: "",
      creationModel: "",
      creationThinkingLevel: "medium",
    },
    chat: {
      messages: [],
      input: "",
      images: [],
      streaming: false,
      compacting: false,
      streamKey: "",
      loadingHistory: false,
      queuedSteering: [],
      queuedFollowUp: [],
      model: null,
      thinkingLevel: null,
      availableModels: [],
      availableThinkingLevels: [],
      contextUsage: null,
    },
    ui: { theme: "light" },
  };
}

function slotFor(state: AppState, hostId: string): HostSlot {
  return state.hosts.slots[hostId] || emptySlot();
}

function updateSlot(state: AppState, hostId: string, patch: Partial<HostSlot>): AppState {
  return {
    ...state,
    hosts: {
      ...state.hosts,
      slots: { ...state.hosts.slots, [hostId]: { ...slotFor(state, hostId), ...patch } },
    },
  };
}

function mergeSessions(existing: Session[], incoming: Session[]): Session[] {
  return [
    ...existing.filter((old) => !incoming.some((next) => next.id === old.id)),
    ...incoming,
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function useAppState(relayUrl: string) {
  const [state, setState] = useState(() => createInitialState(relayUrl));
  const update = useCallback((change: StateUpdate) => setState(change), []);
  const api = useMemo(
    () => ({
      applyInbound: (updates: StateUpdate[]) =>
        update((current) => updates.reduce((next, effect) => effect(next), current)),
      configured: () =>
        update((current) => ({ ...current, auth: { ...current.auth, configured: true } })),
      authenticated: (token: string, user: User, hosts: Host[]) =>
        update((current) => {
          const activeId = hosts[0]?.id || "";
          return {
            ...current,
            auth: { ...current.auth, configured: true, locked: false, token, user, password: "" },
            hosts: { ...current.hosts, list: hosts, activeId, slots: {} },
            session: { ...current.session, deviceFilter: activeId },
          };
        }),
      locked: (locked: boolean) =>
        update((current) => ({ ...current, auth: { ...current.auth, locked } })),
      logout: () =>
        update((current) => ({
          ...createInitialState(current.relay.url),
          auth: { ...createInitialState(current.relay.url).auth, configured: true },
        })),
      username: (username: string) =>
        update((current) => ({ ...current, auth: { ...current.auth, username } })),
      password: (password: string) =>
        update((current) => ({ ...current, auth: { ...current.auth, password } })),
      biometric: (biometric: boolean) =>
        update((current) => ({ ...current, auth: { ...current.auth, biometric } })),
      relayUrl: (url: string) =>
        update((current) => ({ ...current, relay: { ...current.relay, url } })),
      pairingCode: (pairingCode: string) =>
        update((current) => ({ ...current, relay: { ...current.relay, pairingCode } })),
      hosts: (hosts: Host[]) =>
        update((current) => ({ ...current, hosts: { ...current.hosts, list: hosts } })),
      connected: (id: string) =>
        update((current) => ({
          ...current,
          hosts: {
            ...current.hosts,
            connectedIds: current.hosts.connectedIds.includes(id)
              ? current.hosts.connectedIds
              : [...current.hosts.connectedIds, id],
          },
          conn: { ...current.conn, status: "已连接", notice: "" },
        })),
      disconnected: (id: string) =>
        update((current) => ({
          ...current,
          hosts: {
            ...current.hosts,
            connectedIds: current.hosts.connectedIds.filter((hostId) => hostId !== id),
          },
        })),
      slotProjects: (hostId: string, projects: AppState["hosts"]["slots"][string]["projects"]) =>
        update((current) => updateSlot(current, hostId, { projects })),
      slotSessions: (hostId: string, sessions: Session[]) =>
        update((current) =>
          updateSlot(current, hostId, {
            sessions: mergeSessions(slotFor(current, hostId).sessions, sessions),
          }),
        ),
      slotModels: (hostId: string, models: ModelOption[], defaultModel: string) =>
        update((current) => updateSlot(current, hostId, { models, defaultModel })),
      directory: (hostId: string, directory: string) =>
        update((current) => updateSlot(current, hostId, { directory })),
      page: (page: Page) =>
        update((current) => ({ ...current, nav: { ...current.nav, page, chatOpen: false } })),
      openChat: () =>
        update((current) => ({ ...current, nav: { ...current.nav, chatOpen: true } })),
      closeChat: () =>
        update((current) => ({ ...current, nav: { ...current.nav, chatOpen: false } })),
      notice: (notice: string) =>
        update((current) => ({ ...current, conn: { ...current.conn, notice } })),
      fail: (notice: string) =>
        update((current) => ({ ...current, conn: { ...current.conn, notice, status: "错误" } })),
      expandedProject: (expandedProject: string) =>
        update((current) => ({ ...current, session: { ...current.session, expandedProject } })),
      projectName: (projectName: string) =>
        update((current) => ({ ...current, session: { ...current.session, projectName } })),
      projectDirectory: (projectDirectory: string) =>
        update((current) => ({ ...current, session: { ...current.session, projectDirectory } })),
      deviceFilter: (deviceFilter: string) =>
        update((current) => ({
          ...current,
          session: { ...current.session, deviceFilter, projectFilter: "" },
        })),
      projectFilter: (projectFilter: string) =>
        update((current) => ({ ...current, session: { ...current.session, projectFilter } })),
      creatingProject: (creatingProjectId: string) =>
        update((current) => ({ ...current, session: { ...current.session, creatingProjectId } })),
      creationModel: (creationModel: string) =>
        update((current) => ({ ...current, session: { ...current.session, creationModel } })),
      creationThinking: (creationThinkingLevel: ThinkingLevel) =>
        update((current) => ({
          ...current,
          session: { ...current.session, creationThinkingLevel },
        })),
      chatInput: (input: string) =>
        update((current) => ({ ...current, chat: { ...current.chat, input } })),
      chatImages: (images: PromptImage[]) =>
        update((current) => ({ ...current, chat: { ...current.chat, images } })),
      chatCompacting: (compacting: boolean) =>
        update((current) => ({ ...current, chat: { ...current.chat, compacting } })),
      loadingHistory: (loadingHistory: boolean) =>
        update((current) => ({ ...current, chat: { ...current.chat, loadingHistory } })),
      configOptions: (parsed: {
        models: ModelOption[];
        modelRef: string;
        levels: string[];
        level: string;
      }) =>
        update((current) => {
          const model = parsed.modelRef
            ? (parsed.models.find((m) => `${m.provider}/${m.id}` === parsed.modelRef) ?? null)
            : null;
          return {
            ...current,
            chat: {
              ...current.chat,
              model,
              thinkingLevel: parsed.level as ThinkingLevel,
              availableModels: parsed.models,
              availableThinkingLevels: parsed.levels as ThinkingLevel[],
            },
          };
        }),
      configUpdate: (configId: string, value: string) =>
        update((current) => {
          if (configId === "model") {
            const model =
              current.chat.availableModels.find((m) => `${m.provider}/${m.id}` === value) ?? null;
            return { ...current, chat: { ...current.chat, model } };
          }
          if (configId === "thinkingLevel") {
            return {
              ...current,
              chat: { ...current.chat, thinkingLevel: value as ThinkingLevel },
            };
          }
          return current;
        }),
      chatMessages: (messages: ChatMessage[]) =>
        update((current) => ({ ...current, chat: { ...current.chat, messages } })),
      // 仅当当前消息为空时才应用缓存，避免慢速的 AsyncStorage 读取覆盖
      // 刚通过 get_messages 拉取到的权威历史，导致最新消息消失。
      chatMessagesIfEmpty: (messages: ChatMessage[]) =>
        update((current) =>
          current.chat.messages.length === 0
            ? { ...current, chat: { ...current.chat, messages } }
            : current,
        ),
      addMessage: (message: ChatMessage) =>
        update((current) => ({
          ...current,
          chat: { ...current.chat, messages: [...current.chat.messages, message] },
        })),
      clearChat: () =>
        update((current) => ({
          ...current,
          chat: {
            ...current.chat,
            messages: [],
            input: "",
            images: [],
            streaming: false,
            compacting: false,
            streamKey: "",
            queuedSteering: [],
            queuedFollowUp: [],
            model: null,
            thinkingLevel: null,
            availableModels: [],
            availableThinkingLevels: [],
            contextUsage: null,
          },
        })),
      controls: (
        patch: Partial<
          Pick<
            AppState["chat"],
            "model" | "thinkingLevel" | "availableModels" | "availableThinkingLevels"
          >
        >,
      ) => update((current) => ({ ...current, chat: { ...current.chat, ...patch } })),
      contextUsage: (contextUsage: AppState["chat"]["contextUsage"]) =>
        update((current) => ({ ...current, chat: { ...current.chat, contextUsage } })),
      streaming: (streaming: boolean) =>
        update((current) => ({
          ...current,
          chat: { ...current.chat, streaming, streamKey: streaming ? createMessageId() : "" },
          conn: { ...current.conn, status: streaming ? "Pi 正在回复" : "已连接" },
        })),
      appendDelta: (delta: string, thinking: boolean) =>
        update((current) => {
          const streamKey = current.chat.streamKey || createMessageId();
          const message = current.chat.messages.find((item) => item.id === streamKey);
          if (!message)
            return {
              ...current,
              chat: {
                ...current.chat,
                streamKey,
                messages: [
                  ...current.chat.messages,
                  {
                    id: streamKey,
                    role: "assistant",
                    text: thinking ? "" : delta,
                    reasoning: thinking ? delta : undefined,
                  },
                ],
              },
            };
          return {
            ...current,
            chat: {
              ...current.chat,
              streamKey,
              messages: current.chat.messages.map((item) =>
                item.id !== streamKey
                  ? item
                  : thinking
                    ? { ...item, reasoning: (item.reasoning || "") + delta }
                    : { ...item, text: item.text + delta },
              ),
            },
          };
        }),
      appendToolCall: (toolCall: ToolCall) =>
        update((current) => {
          const streamKey = current.chat.streamKey || createMessageId();
          const message = current.chat.messages.find((item) => item.id === streamKey);
          const next = [...(message?.toolCalls || []), toolCall];
          if (!message)
            return {
              ...current,
              chat: {
                ...current.chat,
                streamKey,
                messages: [
                  ...current.chat.messages,
                  { id: streamKey, role: "assistant", text: "", toolCalls: [toolCall] },
                ],
              },
            };
          return {
            ...current,
            chat: {
              ...current.chat,
              streamKey,
              messages: current.chat.messages.map((item) =>
                item.id !== streamKey ? item : { ...item, toolCalls: next },
              ),
            },
          };
        }),
      toggleTheme: () =>
        update((current) => ({
          ...current,
          ui: { ...current.ui, theme: current.ui.theme === "light" ? "dark" : "light" },
        })),
    }),
    [update],
  );
  return { state, api };
}
