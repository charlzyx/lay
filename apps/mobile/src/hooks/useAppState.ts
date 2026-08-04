import { createMessageId } from "../domain/id";
import type { AppAction, AppState, HostSlot } from "../domain/state";
import type { MessageRole, Page, Session } from "../domain/types";

export type { AppAction, AppState, HostSlot } from "../domain/state";

const emptySlot = (): HostSlot => ({ projects: [], sessions: [], directory: "" });

export function createInitialState(relayUrl: string): AppState {
  return {
    auth: { configured: false, locked: false, biometric: true, token: "", user: null, username: "", password: "" },
    relay: { url: relayUrl, pairingCode: "" },
    hosts: { list: [], activeId: "", connectedIds: [], slots: {} },
    nav: { page: "sessions", chatOpen: false },
    conn: { status: "未连接", notice: "" },
    session: { expandedProject: "", projectName: "", projectDirectory: "", deviceFilter: "", projectFilter: "" },
    chat: { messages: [], input: "", images: [], streaming: false, streamKey: "" },
    ui: { theme: "light" },
  };
}

function slotFor(state: AppState, hostId: string): HostSlot {
  return state.hosts.slots[hostId] || emptySlot();
}

function updateSlot(state: AppState, hostId: string, patch: Partial<HostSlot>): AppState {
  const current = slotFor(state, hostId);
  return {
    ...state,
    hosts: {
      ...state.hosts,
      slots: { ...state.hosts.slots, [hostId]: { ...current, ...patch } },
    },
  };
}

function mergeSessions(existing: Session[], incoming: Session[]): Session[] {
  return [...existing.filter((o) => !incoming.some((s) => s.id === o.id)), ...incoming].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt),
  );
}

export function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case "AUTH_CONFIGURED":
      return { ...state, auth: { ...state.auth, configured: true } };

    case "AUTH_AUTHENTICATED": {
      const activeId = action.hosts[0]?.id || "";
      return {
        ...state,
        auth: { ...state.auth, configured: true, locked: false, token: action.token, user: action.user, password: "" },
        hosts: { ...state.hosts, list: action.hosts, activeId, slots: {} },
        session: { ...state.session, deviceFilter: activeId },
        nav: action.navigateToMe ? { ...state.nav, page: "me" as Page } : state.nav,
      };
    }

    case "AUTH_LOCKED":
      return { ...state, auth: { ...state.auth, locked: action.locked } };

    case "AUTH_LOGOUT":
      return { ...createInitialState(state.relay.url), auth: { ...createInitialState(state.relay.url).auth, configured: true } };

    case "AUTH_SET_FIELD":
      return { ...state, auth: { ...state.auth, [action.field]: action.value } };

    case "SET_BIOMETRIC":
      return { ...state, auth: { ...state.auth, biometric: action.enabled } };

    case "SET_RELAY_URL":
      return { ...state, relay: { ...state.relay, url: action.url } };

    case "SET_PAIRING_CODE":
      return { ...state, relay: { ...state.relay, pairingCode: action.code } };

    case "HOSTS_SET": {
      const activeId = (action.setActive && action.hosts[0]) ? action.hosts[0].id : state.hosts.activeId;
      return {
        ...state,
        hosts: { ...state.hosts, list: action.hosts, activeId },
        session: { ...state.session, deviceFilter: activeId },
      };
    }

    case "HOST_SELECT":
      return {
        ...state,
        hosts: { ...state.hosts, activeId: action.id },
        session: { ...state.session, deviceFilter: action.id, projectFilter: "" },
      };

    case "HOST_CONNECTED":
      return {
        ...state,
        hosts: {
          ...state.hosts,
          connectedIds: state.hosts.connectedIds.includes(action.id)
            ? state.hosts.connectedIds
            : [...state.hosts.connectedIds, action.id],
        },
        conn: { ...state.conn, status: "已连接", notice: "" },
      };

    case "HOST_DISCONNECTED":
      return {
        ...state,
        hosts: {
          ...state.hosts,
          connectedIds: state.hosts.connectedIds.filter((id) => id !== action.id),
        },
      };

    case "HOST_SLOT_UPDATE": {
      let next = updateSlot(state, action.hostId, action.slot);
      const slot = next.hosts.slots[action.hostId];
      if (action.slot.sessions && slot) {
        const merged = mergeSessions(slotFor(state, action.hostId).sessions, action.slot.sessions);
        next = updateSlot(next, action.hostId, { sessions: merged });
      }
      return next;
    }

    case "SET_PAGE":
      return { ...state, nav: { ...state.nav, page: action.page, chatOpen: false } };

    case "OPEN_CHAT":
      return { ...state, nav: { ...state.nav, chatOpen: true } };

    case "CLOSE_CHAT":
      return { ...state, nav: { ...state.nav, chatOpen: false } };

    case "SET_STATUS":
      return { ...state, conn: { ...state.conn, status: action.status } };

    case "SET_NOTICE":
      return { ...state, conn: { ...state.conn, notice: action.notice } };

    case "FAIL":
      return { ...state, conn: { ...state.conn, notice: action.message, status: "错误" } };

    case "SET_EXPANDED_PROJECT":
      return { ...state, session: { ...state.session, expandedProject: action.id } };

    case "SET_PROJECT_NAME":
      return { ...state, session: { ...state.session, projectName: action.name } };

    case "SET_PROJECT_DIRECTORY":
      return { ...state, session: { ...state.session, projectDirectory: action.directory } };

    case "SET_DEVICE_FILTER":
      return { ...state, session: { ...state.session, deviceFilter: action.id, projectFilter: "" } };

    case "SET_PROJECT_FILTER":
      return { ...state, session: { ...state.session, projectFilter: action.id } };

    case "CHAT_ADD_MESSAGE":
      return { ...state, chat: { ...state.chat, messages: [...state.chat.messages, action.message] } };

    case "CHAT_APPEND_DELTA": {
      const key = state.chat.streamKey || createMessageId();
      const existing = state.chat.messages.find((m) => m.id === key);
      if (!existing) {
        return {
          ...state,
          chat: {
            ...state.chat,
            streamKey: key,
            messages: [...state.chat.messages, {
              id: key, role: "assistant" as MessageRole,
              text: action.thinking ? "" : action.delta,
              reasoning: action.thinking ? action.delta : undefined,
            }],
          },
        };
      }
      return {
        ...state,
        chat: {
          ...state.chat,
          messages: state.chat.messages.map((m) =>
            m.id !== key ? m : action.thinking
              ? { ...m, reasoning: (m.reasoning || "") + action.delta }
              : { ...m, text: m.text + action.delta },
          ),
        },
      };
    }

    case "CHAT_SET_INPUT":
      return { ...state, chat: { ...state.chat, input: action.input } };

    case "CHAT_SET_IMAGES":
      return { ...state, chat: { ...state.chat, images: action.images } };

    case "CHAT_START_STREAMING":
      return { ...state, chat: { ...state.chat, streaming: true, streamKey: createMessageId() }, conn: { ...state.conn, status: "Pi 正在回复" } };

    case "CHAT_STOP_STREAMING":
      return { ...state, chat: { ...state.chat, streaming: false, streamKey: "" }, conn: { ...state.conn, status: "已连接" } };

    case "CHAT_CLEAR":
      return { ...state, chat: { ...state.chat, messages: [], input: "", images: [], streaming: false, streamKey: "" } };

    case "TOGGLE_THEME":
      return { ...state, ui: { ...state.ui, theme: state.ui.theme === "light" ? "dark" : "light" } };

    default:
      return state;
  }
}
