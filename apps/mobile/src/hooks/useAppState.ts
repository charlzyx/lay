import type { ChatMessage, Host, MessageRole, Page, Project, PromptImage, Session, User } from "../domain/types";

export type AppState = {
  auth: {
    configured: boolean;
    locked: boolean;
    biometric: boolean;
    token: string;
    user: User | null;
    username: string;
    password: string;
  };
  relay: {
    url: string;
    pairingCode: string;
  };
  hosts: {
    list: Host[];
    activeId: string;
    connectedIds: string[];
  };
  nav: {
    page: Page;
    chatOpen: boolean;
  };
  conn: {
    connected: boolean;
    status: string;
    notice: string;
  };
  session: {
    projects: Project[];
    sessions: Session[];
    directory: string;
    loadedHost: string;
    expandedProject: string;
    projectName: string;
    projectDirectory: string;
    deviceFilter: string;
    projectFilter: string;
  };
  chat: {
    messages: ChatMessage[];
    input: string;
    images: PromptImage[];
    streaming: boolean;
  };
  ui: {
    theme: "light" | "dark";
  };
};

export type AppAction =
  | { type: "AUTH_CONFIGURED" }
  | { type: "AUTH_RESTORED"; token: string; user: User; hosts: Host[] }
  | { type: "AUTH_LOCKED"; locked: boolean }
  | { type: "AUTH_LOGIN"; token: string; user: User; hosts: Host[] }
  | { type: "AUTH_LOGOUT" }
  | { type: "AUTH_SET_FIELD"; field: "username" | "password"; value: string }
  | { type: "SET_BIOMETRIC"; enabled: boolean }
  | { type: "SET_RELAY_URL"; url: string }
  | { type: "SET_PAIRING_CODE"; code: string }
  | { type: "HOSTS_SET"; hosts: Host[]; setActive?: boolean }
  | { type: "HOST_SELECT"; id: string; connected: boolean }
  | { type: "HOST_CONNECTED"; id: string }
  | { type: "HOST_DISCONNECTED"; id: string }
  | { type: "SET_PAGE"; page: Page }
  | { type: "OPEN_CHAT" }
  | { type: "CLOSE_CHAT" }
  | { type: "CONNECTING" }
  | { type: "CONNECTED" }
  | { type: "DISCONNECTED" }
  | { type: "SET_STATUS"; status: string }
  | { type: "SET_NOTICE"; notice: string }
  | { type: "FAIL"; message: string }
  | { type: "PROJECTS_LOADED"; projects: Project[]; hostId: string }
  | { type: "SESSIONS_MERGE"; sessions: Session[] }
  | { type: "SESSION_CREATED_OR_RESUMED"; session: Session }
  | { type: "SET_DIRECTORY"; directory: string }
  | { type: "SET_EXPANDED_PROJECT"; id: string }
  | { type: "SET_PROJECT_NAME"; name: string }
  | { type: "SET_PROJECT_DIRECTORY"; directory: string }
  | { type: "SET_DEVICE_FILTER"; id: string }
  | { type: "SET_PROJECT_FILTER"; id: string }
  | { type: "CHAT_ADD_MESSAGE"; message: ChatMessage }
  | { type: "CHAT_APPEND"; key: string; delta: string; thinking: boolean }
  | { type: "CHAT_SET_INPUT"; input: string }
  | { type: "CHAT_SET_IMAGES"; images: PromptImage[] }
  | { type: "CHAT_START_STREAMING" }
  | { type: "CHAT_STOP_STREAMING" }
  | { type: "CHAT_CLEAR" }
  | { type: "TOGGLE_THEME" }
  | { type: "CLEAR_SESSION_DATA" };

export function createInitialState(relayUrl: string): AppState {
  return {
    auth: { configured: false, locked: false, biometric: true, token: "", user: null, username: "", password: "" },
    relay: { url: relayUrl, pairingCode: "" },
    hosts: { list: [], activeId: "", connectedIds: [] },
    nav: { page: "sessions", chatOpen: false },
    conn: { connected: false, status: "未连接", notice: "" },
    session: {
      projects: [], sessions: [], directory: "", loadedHost: "",
      expandedProject: "", projectName: "", projectDirectory: "",
      deviceFilter: "", projectFilter: "",
    },
    chat: { messages: [], input: "", images: [], streaming: false },
    ui: { theme: "light" },
  };
}

export function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case "AUTH_CONFIGURED":
      return { ...state, auth: { ...state.auth, configured: true } };

    case "AUTH_RESTORED":
      return {
        ...state,
        auth: { ...state.auth, configured: true, locked: false, token: action.token, user: action.user },
        hosts: {
          ...state.hosts,
          list: action.hosts,
          activeId: action.hosts[0]?.id || "",
        },
        session: {
          ...state.session,
          deviceFilter: action.hosts[0]?.id || "",
        },
      };

    case "AUTH_LOCKED":
      return { ...state, auth: { ...state.auth, locked: action.locked } };

    case "AUTH_LOGIN":
      return {
        ...state,
        auth: { ...state.auth, token: action.token, user: action.user, password: "", locked: false },
        hosts: {
          ...state.hosts,
          list: action.hosts,
          activeId: action.hosts[0]?.id || "",
        },
        session: {
          ...state.session,
          deviceFilter: action.hosts[0]?.id || "",
        },
        nav: { ...state.nav, page: "me" },
      };

    case "AUTH_LOGOUT":
      return {
        ...createInitialState(state.relay.url),
        auth: { ...createInitialState(state.relay.url).auth, configured: true },
      };

    case "AUTH_SET_FIELD":
      return { ...state, auth: { ...state.auth, [action.field]: action.value } };

    case "SET_BIOMETRIC":
      return { ...state, auth: { ...state.auth, biometric: action.enabled } };

    case "SET_RELAY_URL":
      return { ...state, relay: { ...state.relay, url: action.url } };

    case "SET_PAIRING_CODE":
      return { ...state, relay: { ...state.relay, pairingCode: action.code } };

    case "HOSTS_SET":
      return {
        ...state,
        hosts: {
          ...state.hosts,
          list: action.hosts,
          activeId: action.setActive && action.hosts[0] ? action.hosts[0].id : state.hosts.activeId,
        },
        session: action.setActive && action.hosts[0]
          ? { ...state.session, deviceFilter: action.hosts[0].id }
          : state.session,
      };

    case "HOST_SELECT":
      return {
        ...state,
        hosts: { ...state.hosts, activeId: action.id },
        conn: { ...state.conn, connected: action.connected, notice: "", status: action.connected ? "已连接" : "已选择设备，请连接" },
        session: {
          ...state.session,
          loadedHost: action.connected ? action.id : "",
          projects: action.connected ? state.session.projects : [],
          sessions: action.connected ? state.session.sessions : [],
          deviceFilter: action.id,
          projectFilter: "",
        },
        chat: { ...state.chat, streaming: false },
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
        conn: state.hosts.activeId === action.id
          ? { ...state.conn, connected: true, status: "已连接", notice: "" }
          : state.conn,
      };

    case "HOST_DISCONNECTED":
      return {
        ...state,
        hosts: {
          ...state.hosts,
          connectedIds: state.hosts.connectedIds.filter((id) => id !== action.id),
        },
        conn: state.hosts.activeId === action.id
          ? { ...state.conn, connected: false, status: "已断开" }
          : state.conn,
        chat: state.hosts.activeId === action.id
          ? { ...state.chat, streaming: false }
          : state.chat,
      };

    case "SET_PAGE":
      return { ...state, nav: { ...state.nav, page: action.page, chatOpen: false } };

    case "OPEN_CHAT":
      return { ...state, nav: { ...state.nav, chatOpen: true } };

    case "CLOSE_CHAT":
      return { ...state, nav: { ...state.nav, chatOpen: false } };

    case "CONNECTING":
      return { ...state, conn: { ...state.conn, connected: false, status: "连接中", notice: "" } };

    case "CONNECTED":
      return { ...state, conn: { ...state.conn, connected: true, status: "已连接", notice: "" } };

    case "DISCONNECTED":
      return { ...state, conn: { ...state.conn, connected: false, status: "已断开" }, chat: { ...state.chat, streaming: false } };

    case "SET_STATUS":
      return { ...state, conn: { ...state.conn, status: action.status } };

    case "SET_NOTICE":
      return { ...state, conn: { ...state.conn, notice: action.notice } };

    case "FAIL":
      return { ...state, conn: { ...state.conn, notice: action.message, status: "错误" } };

    case "PROJECTS_LOADED":
      return {
        ...state,
        session: { ...state.session, projects: action.projects, sessions: [], loadedHost: action.hostId },
      };

    case "SESSIONS_MERGE":
      return {
        ...state,
        session: {
          ...state.session,
          sessions: [...state.session.sessions.filter(
            (old) => !action.sessions.some((s) => s.id === old.id)
          ), ...action.sessions].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        },
      };

    case "SESSION_CREATED_OR_RESUMED":
      return {
        ...state,
        session: {
          ...state.session,
          sessions: [
            action.session,
            ...state.session.sessions.filter((s) => s.id !== action.session.id),
          ],
        },
      };

    case "SET_DIRECTORY":
      return { ...state, session: { ...state.session, directory: action.directory } };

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

    case "CHAT_APPEND": {
      const existing = state.chat.messages.find((m) => m.id === action.key);
      if (!existing) {
        return {
          ...state,
          chat: {
            ...state.chat,
            messages: [...state.chat.messages, {
              id: action.key,
              role: "assistant" as MessageRole,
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
            m.id !== action.key ? m
              : action.thinking
                ? { ...m, reasoning: (m.reasoning || "") + action.delta }
                : { ...m, text: m.text + action.delta }
          ),
        },
      };
    }

    case "CHAT_SET_INPUT":
      return { ...state, chat: { ...state.chat, input: action.input } };

    case "CHAT_SET_IMAGES":
      return { ...state, chat: { ...state.chat, images: action.images } };

    case "CHAT_START_STREAMING":
      return { ...state, chat: { ...state.chat, streaming: true }, conn: { ...state.conn, status: "Pi 正在回复" } };

    case "CHAT_STOP_STREAMING":
      return { ...state, chat: { ...state.chat, streaming: false }, conn: { ...state.conn, status: "已连接" } };

    case "CHAT_CLEAR":
      return { ...state, chat: { ...state.chat, messages: [], input: "", images: [], streaming: false } };

    case "TOGGLE_THEME":
      return { ...state, ui: { ...state.ui, theme: state.ui.theme === "light" ? "dark" : "light" } };

    case "CLEAR_SESSION_DATA":
      return {
        ...state,
        session: { ...state.session, projects: [], sessions: [], loadedHost: "" },
        chat: { ...state.chat, messages: [] },
      };

    default:
      return state;
  }
}

export function createMessageId(): string {
  try {
    return require("expo-crypto").randomUUID();
  } catch {
    return `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}
