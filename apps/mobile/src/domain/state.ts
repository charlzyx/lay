import type { ChatMessage, Host, Page, Project, PromptImage, Session, User } from "./types";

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
    streamKey: string;
  };
  ui: {
    theme: "light" | "dark";
  };
};

export type AppAction =
  | { type: "AUTH_CONFIGURED" }
  | { type: "AUTH_AUTHENTICATED"; token: string; user: User; hosts: Host[]; navigateToMe?: boolean }
  | { type: "AUTH_LOCKED"; locked: boolean }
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
  | { type: "CHAT_APPEND_DELTA"; delta: string; thinking: boolean }
  | { type: "CHAT_SET_INPUT"; input: string }
  | { type: "CHAT_SET_IMAGES"; images: PromptImage[] }
  | { type: "CHAT_START_STREAMING" }
  | { type: "CHAT_STOP_STREAMING" }
  | { type: "CHAT_CLEAR" }
  | { type: "TOGGLE_THEME" }
  | { type: "CLEAR_SESSION_DATA" };
