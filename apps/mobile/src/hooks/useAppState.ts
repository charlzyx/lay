import { useCallback, useMemo, useState } from "react";
import type { AppState, HostSlot, StateUpdate } from "../domain/state";
import type {
  AcpClientRequest,
  ChatMessage,
  Host,
  ModelOption,
  Page,
  PromptImage,
  Session,
  ThinkingLevel,
  User,
} from "../domain/types";
import { createMessageId } from "../domain/id";
import { storage } from "../storage";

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
    conn: { status: "未连接", notice: "", syncing: false },
    session: {
      expandedProject: "",
      projectName: "",
      projectDirectory: "",
      deviceFilter: "",
      projectFilter: "",
      creatingProjectId: "",
      creationModel: "",
      creationThinkingLevel: "medium",
      creationAgentId: "pi",
    },
    chat: {
      messages: [],
      input: "",
      images: [],
      streaming: false,
      streamKey: "",
      loadingHistory: false,
      queuedFollowUp: [],
      steeringMessages: [],
      model: null,
      thinkingLevel: null,
      availableModels: [],
      availableThinkingLevels: [],
      configOptions: [],
      availableAgents: [],
      clientRequests: {},
    },
    ui: {
      theme: "light",
      themeColor: storage.getString("ui.themeColor") || "purple",
      themeCustomColor: storage.getString("ui.themeCustomColor") || "#5630dc",
    },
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
      syncing: (syncing: boolean) =>
        update((current) => ({ ...current, conn: { ...current.conn, syncing } })),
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
      creationAgent: (creationAgentId: string) =>
        update((current) => ({ ...current, session: { ...current.session, creationAgentId } })),
      availableAgents: (availableAgents: import("../domain/types").AgentOption[]) =>
        update((current) => ({ ...current, chat: { ...current.chat, availableAgents } })),
      chatInput: (input: string) =>
        update((current) => ({ ...current, chat: { ...current.chat, input } })),
      chatImages: (images: PromptImage[]) =>
        update((current) => ({ ...current, chat: { ...current.chat, images } })),
      loadingHistory: (loadingHistory: boolean) =>
        update((current) => ({ ...current, chat: { ...current.chat, loadingHistory } })),
      configOptions: (parsed: {
        modelRef: string;
        items: import("../domain/acp").AcpConfigOption[];
      }) =>
        update((current) => {
          const modelItem = parsed.items.find((i) => i.id === "model");
          const thoughtItem = parsed.items.find(
            (i) => i.id === "thinkingLevel" || i.id === "thought_level",
          );
          const model = modelItem
            ? {
                provider: modelItem.currentValue.split("/")[0] || modelItem.currentValue,
                id: modelItem.currentValue.split("/")[1] || modelItem.currentValue,
                contextWindow: 0,
                reasoning: false,
              }
            : null;
          return {
            ...current,
            chat: {
              ...current.chat,
              model,
              thinkingLevel: (thoughtItem?.currentValue || null) as ThinkingLevel | null,
              availableModels: modelItem
                ? modelItem.options.map((o) => {
                    const [provider, id] = o.value.split("/");
                    return { provider: provider || o.value, id: id || o.value, contextWindow: 0, reasoning: false };
                  })
                : [],
              availableThinkingLevels: (thoughtItem?.options.map((o) => o.value) || []) as ThinkingLevel[],
              configOptions: parsed.items,
            },
          };
        }),
      configUpdate: (configId: string, value: string) =>
        update((current) => {
          const model =
            configId === "model"
              ? (current.chat.availableModels.find(
                  (m) => `${m.provider}/${m.id}` === value,
                ) ?? null)
              : current.chat.model;
          const thinkingLevel =
            configId === "thinkingLevel" || configId === "thought_level"
              ? (value as ThinkingLevel)
              : current.chat.thinkingLevel;
          const configOptions = current.chat.configOptions.map((item) =>
            item.id === configId ? { ...item, currentValue: value } : item,
          );
          return { ...current, chat: { ...current.chat, model, thinkingLevel, configOptions } };
        }),
      chatMessages: (messages: ChatMessage[]) =>
        update((current) => ({ ...current, chat: { ...current.chat, messages } })),
      // 仅当当前消息为空时才应用缓存，避免慢速的本地存储读取
      // 覆盖 ACP session/load 拉取到的权威历史，导致最新消息消失。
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
      removeMessage: (id: string) =>
        update((current) => ({
          ...current,
          chat: {
            ...current.chat,
            messages: current.chat.messages.filter((message) => message.id !== id),
          },
        })),
      queuedFollowUpAdd: (id: string) =>
        update((current) =>
          current.chat.queuedFollowUp.includes(id)
            ? current
            : {
                ...current,
                chat: {
                  ...current.chat,
                  queuedFollowUp: [...current.chat.queuedFollowUp, id],
                },
              },
        ),
      queuedFollowUpRemove: (id: string) =>
        update((current) => ({
          ...current,
          chat: {
            ...current.chat,
            queuedFollowUp: current.chat.queuedFollowUp.filter((qid) => qid !== id),
          },
        })),
      steeringMessagesAdd: (id: string) =>
        update((current) =>
          current.chat.steeringMessages.includes(id)
            ? current
            : {
                ...current,
                chat: {
                  ...current.chat,
                  steeringMessages: [...current.chat.steeringMessages, id],
                },
              },
        ),
      steeringMessagesRemove: (id: string) =>
        update((current) => ({
          ...current,
          chat: {
            ...current.chat,
            steeringMessages: current.chat.steeringMessages.filter((sid) => sid !== id),
          },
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
            streamKey: "",
            queuedFollowUp: [],
            steeringMessages: [],
            model: null,
            thinkingLevel: null,
            availableModels: [],
            availableThinkingLevels: [],
            configOptions: [],
            clientRequests: {},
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
      enqueueClientRequest: (request: AcpClientRequest) =>
        update((current) => ({
          ...current,
          chat: {
            ...current.chat,
            clientRequests: { ...current.chat.clientRequests, [String(request.id)]: request },
          },
        })),
      removeClientRequest: (id: string | number) =>
        update((current) => {
          const clientRequests = { ...current.chat.clientRequests };
          delete clientRequests[String(id)];
          return { ...current, chat: { ...current.chat, clientRequests } };
        }),
      clearClientRequests: () =>
        update((current) => ({ ...current, chat: { ...current.chat, clientRequests: {} } })),
      streaming: (streaming: boolean, id?: string) =>
        update((current) => ({
          ...current,
          chat: {
            ...current.chat,
            streaming,
            // 回复开始时用该轮 prompt 请求 id 稳定派生消息 id；
            // 结束时保留 streamKey，避免 followUp 间隙到达的 chunk 新建随机消息。
            streamKey: streaming ? id || createMessageId() : current.chat.streamKey,
          },
          conn: { ...current.conn, status: streaming ? "Pi 正在回复" : "已连接" },
        })),

      toggleTheme: () =>
        update((current) => ({
          ...current,
          ui: { ...current.ui, theme: current.ui.theme === "light" ? "dark" : "light" },
        })),
      setThemeColor: (key: string, customHex?: string) =>
        update((current) => {
          storage.set("ui.themeColor", key);
          if (customHex) {
            storage.set("ui.themeCustomColor", customHex);
            return { ...current, ui: { ...current.ui, themeColor: key, themeCustomColor: customHex } };
          }
          return { ...current, ui: { ...current.ui, themeColor: key } };
        }),
    }),
    [update],
  );
  return { state, api };
}
