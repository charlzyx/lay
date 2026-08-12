import type {
  AcpClientRequest,
  ChatMessage,
  AgentOption,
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
    syncing: boolean;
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
    creationAgentId: string;
  };
  chat: {
    messages: ChatMessage[];
    input: string;
    images: PromptImage[];
    streaming: boolean;
    streamKey: string;
    loadingHistory: boolean;
    queuedFollowUp: string[]; // 排队中的用户消息 id（时钟，可切换插队/撤回）
    steeringMessages: string[]; // 插队中的用户消息 id（闪电，直到发送出去）
    model: ModelOption | null;
    thinkingLevel: ThinkingLevel | null;
    availableModels: ModelOption[];
    availableThinkingLevels: ThinkingLevel[];
    configOptions: import("../domain/acp").AcpConfigOption[];
    availableAgents: AgentOption[];
    clientRequests: Record<string, AcpClientRequest>;
  };
  ui: {
    theme: "light" | "dark";
    themeColor: string;
    themeCustomColor: string;
  };
};

export type StateUpdate = (state: AppState) => AppState;
