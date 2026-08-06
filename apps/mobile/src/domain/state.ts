import type {
  ChatMessage,
  ContextUsage,
  Host,
  ModelOption,
  ModelRef,
  Page,
  Project,
  PromptImage,
  Session,
  ThinkingLevel,
  User,
} from "./types";

export type HostSlot = {
  projects: Project[];
  sessions: Session[];
  directory: string;
  models: ModelOption[];
  defaultModel: ModelRef;
  synced: boolean;
};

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
    slots: Record<string, HostSlot>;
  };
  nav: {
    page: Page;
    chatOpen: boolean;
  };
  conn: {
    status: string;
    notice: string;
  };
  session: {
    expandedProject: string;
    projectName: string;
    projectDirectory: string;
    deviceFilter: string;
    projectFilter: string;
    creatingProjectId: string;
    creationModel: ModelRef;
    creationThinkingLevel: ThinkingLevel;
  };
  chat: {
    messages: ChatMessage[];
    input: string;
    images: PromptImage[];
    streaming: boolean;
    compacting: boolean;
    streamKey: string;
    loadingHistory: boolean;
    queuedSteering: string[];
    queuedFollowUp: string[];
    model: ModelOption | null;
    thinkingLevel: ThinkingLevel | null;
    availableModels: ModelOption[];
    availableThinkingLevels: ThinkingLevel[];
    contextUsage: ContextUsage | null;
  };
  ui: {
    theme: "light" | "dark";
  };
};

export type StateUpdate = (state: AppState) => AppState;
