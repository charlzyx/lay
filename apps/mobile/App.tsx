import { LayoutGrid, MessageSquare, User, X } from "lucide-react-native";
import * as ImagePicker from "expo-image-picker";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { FadeIn, SlideInRight } from "react-native-reanimated";

import {
  loadChatCache,
  loadConfigCache,
  saveChatCache,
  saveConfigCache,
} from "./src/chat-cache";
import {
  appBuild,
  appVersion,
  checkForAppUpdate,
  installAppUpdate,
  type AppUpdate,
} from "./src/app-update";
import { AcpRequestPanel } from "./src/components/AcpRequestPanel";
import { Chat } from "./src/components/Chat";
import { Login } from "./src/components/Login";
import { Me } from "./src/components/Me";
import { LoadingDots } from "./src/components/LoadingDots";
import { Projects } from "./src/components/Projects";
import { Sessions } from "./src/components/Sessions";
import { handleInbound } from "./src/domain/dispatcher";
import { createMessageId } from "./src/domain/id";
import {
  acpCancel,
  acpHistoryMerge,
  acpResponse,
  acpInitialize,
  acpPrompt,
  acpSessionLoad,
  acpSetConfigOption,
  parseAcpClientRequest,
  parseAcpSessionUpdate,
  parseConfigOptions,
  type AcpContentBlock,
  type AcpUpdate,
} from "./src/domain/acp";
import type { InboundMessage } from "./src/domain/protocol";
import type {
  ChatMessage,
  Host,
  ModelOption,
  Page,
  PromptImage,
  Project,
  Session,
  ThinkingLevel,
} from "./src/domain/types";
import { useAppState } from "./src/hooks/useAppState";
import { useTunnel } from "./src/hooks/useTunnel";
import { api, relayBases, type User as ApiUser } from "./src/api";
import { ColorContext, makePalettes } from "./src/theme";
import {
  clearSession,
  loadEndpoint,
  loadSession,
  saveBiometricLogin,
  saveEndpoint,
  saveSession,
} from "./src/session";
import { addRelayHistory } from "./src/relay-history";

const DEFAULT_RELAY_URL = process.env.EXPO_PUBLIC_RELAY_URL || "http://relay.example.com:8080";
const MAX_IMAGES = 2;
const MAX_IMAGE_DATA = 256 * 1024;
const PROMPT_DELIVERY_TIMEOUT_MS = 60_000;
const DEVICE_QA_TOKEN = process.env.EXPO_PUBLIC_LAY_DEVICE_QA_TOKEN || "";

// 会话第一条消息时注入一次，告知 agent 移动端渲染约定。
// 不放 connector 透传层，保持透传纯净；ACP 无标准 system prompt，
// 因此作为首条消息前缀带上，仅一次。
const RENDER_CONVENTIONS = `[Lay 客户端渲染约定]
你的回复会展示在 Lay 移动端：
1. 画流程图、时序图、状态图时，用 mermaid 代码块输出（语言标记为 mermaid），客户端自动渲染为图形。
2. 小段 HTML 用 html preview 代码块内嵌输出（如 html preview h=224，h 为预览高度、可省略），客户端自动渲染预览；避免直接粘贴大段 HTML 源码。
3. 完整 HTML 页面先保存为本地文件（如 /tmp/demo.html），再用 html preview 代码块加 @ 路径输出（如 html preview @/tmp/demo.html），客户端自动读取并渲染该文件。
4. Markdown 表格、代码块、列表、链接等标准语法均支持渲染。`;

const pages: Array<{ page: Page; label: string; icon: typeof LayoutGrid }> = [
  { page: "projects", label: "工作台", icon: LayoutGrid },
  { page: "sessions", label: "会话", icon: MessageSquare },
  { page: "me", label: "我的", icon: User },
];
export default function App() {
  const { state, api: stateApi } = useAppState(DEFAULT_RELAY_URL);
  const insets = useSafeAreaInsets();
  const { auth, relay, hosts, nav, conn, session, chat, ui } = state;
  const { width } = useWindowDimensions();
  const wide = width >= 820;
  const listRef = useRef<FlatList<ChatMessage>>(null);
  const tunnelRef = useRef<ReturnType<typeof useTunnel> | null>(null);
  const activeHostRef = useRef("");
  const directoryRef = useRef("");
  const pendingSessionRef = useRef<{ session: Session; hostId: string } | null>(null);
  const pendingCreateRef = useRef<{
    projectId: string;
    hostId: string;
    model: string;
    thinkingLevel: ThinkingLevel;
    agentId: string;
  } | null>(null);
  const pendingPromptRef = useRef<{
    hostId: string;
    id: string;
    message: string;
    images: PromptImage[];
    optimistic: boolean;
    streamingBehavior?: "steer" | "followUp";
  } | null>(null);
  const pendingFileReadsRef = useRef(
    new Map<string, { resolve: (content: string) => void; reject: (error: Error) => void }>(),
  );
  const pendingPromptTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncedProjectKeyRef = useRef(new Map<string, string>());
  const activeSessionRef = useRef<Session | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disconnectNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const authRef = useRef(auth);
  const relayRef = useRef(relay);
  const hostsRef = useRef(hosts.list);
  const draftRef = useRef({ input: chat.input, imageCount: chat.images.length });
  const [sessionAttached, setSessionAttached] = useState(false);
  // 创建会话后首次弹起设置面板（选模型/配置），消费一次后由 Chat 内部去重。
  const [autoOpenSettings, setAutoOpenSettings] = useState(false);
  const [refreshingSessions, setRefreshingSessions] = useState(false);
  const [refreshingProjects, setRefreshingProjects] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<AppUpdate | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const chatMessagesRef = useRef<ChatMessage[]>([]);
  const acpLoadingRef = useRef(false);
  const acpSessionIdRef = useRef("");
  // 当前正在生成的 prompt 请求 id（followUp 队列时区分不同回复的归属）。
  const currentPromptIdRef = useRef("");
  // 会话级消息序号：历史恢复与流式共用，保证同一次会话内 id 连续稳定。
  const acpMsgSeqRef = useRef(0);
  // 通用请求层：未完成请求计数，>0 时顶部显示同步细条。
  const pendingRequestsRef = useRef(0);
  const markRequestStart = useCallback(() => {
    pendingRequestsRef.current += 1;
    stateApi.syncing(true);
  }, [stateApi]);
  const markRequestEnd = useCallback(() => {
    pendingRequestsRef.current = Math.max(0, pendingRequestsRef.current - 1);
    if (pendingRequestsRef.current === 0) stateApi.syncing(false);
  }, [stateApi]);
  // 标记本轮会话（Lay 触发）是否已注入渲染约定：
  // 进入会话后用户第一次实际发送时注入一次，历史消息不触发。
  const conventionsInjectedRef = useRef(false);
  const acpPendingRef = useRef(new Map<string, { kind: "load" | "prompt" | "config"; hostId: string; sessionId: string }>());
  const clearAcpContext = useCallback(() => {
    acpPendingRef.current.clear();
    acpLoadingRef.current = false;
    acpSessionIdRef.current = "";
    acpMsgSeqRef.current = 0;
    conventionsInjectedRef.current = false;
    stateApi.loadingHistory(false);
    stateApi.clearClientRequests();
  }, [stateApi]);
  authRef.current = auth;
  relayRef.current = relay;
  hostsRef.current = hosts.list;
  draftRef.current = { input: chat.input, imageCount: chat.images.length };

  const clearPendingPrompt = useCallback((restoreText = false) => {
    const pending = pendingPromptRef.current;
    if (pending && restoreText) {
      if (pending.optimistic) stateApi.removeMessage(pending.id);
      if (pending.message && !pending.images.length) stateApi.chatInput(pending.message);
    }
    pendingPromptRef.current = null;
    clearTimeout(pendingPromptTimerRef.current);
  }, [stateApi]);

  const fetchRemoteHtml = useCallback(
    (path: string): Promise<string> => {
      return new Promise((resolve, reject) => {
        const hostId = activeHostRef.current;
        if (!hostId || !tunnelRef.current?.isConnected(hostId)) {
          reject(new Error("设备未连接，无法读取远程文件"));
          return;
        }
        const id = createMessageId();
        pendingFileReadsRef.current.set(id, { resolve, reject });
        if (!tunnelRef.current.send(hostId, { type: "file.read", id, path })) {
          pendingFileReadsRef.current.delete(id);
          reject(new Error("文件读取请求发送失败"));
          return;
        }
        setTimeout(() => {
          if (pendingFileReadsRef.current.delete(id)) {
            reject(new Error("读取远程文件超时"));
          }
        }, 15000);
      });
    },
    [],
  );

  // 处理 ACP session/update：历史回放或流式输出
  const applyAcpUpdate = useCallback(
    (hostId: string, parsed: { sessionId: string; update: AcpUpdate }) => {
      const { update } = parsed;
      if (__DEV__) console.log(`[lay] acpUpdate`, hostId, parsed.sessionId, JSON.stringify(update).slice(0, 200));
      if (hostId !== activeHostRef.current || parsed.sessionId !== acpSessionIdRef.current) return;
      // 历史恢复与流式共用同一合并逻辑与同一消息序号：
      // 消息 id 在会话内连续稳定（h-1, h-2, ...），不再有历史/流式两套 id。
      const nextId = () => `h-${++acpMsgSeqRef.current}`;
      const next = acpHistoryMerge(chatMessagesRef.current, update, nextId, currentPromptIdRef.current || undefined);
      chatMessagesRef.current = next;
      stateApi.chatMessages(next);
      if (update.sessionUpdate === "config_option_update") stateApi.configUpdate(update.configId, update.value);
    },
    [stateApi],
  );

  // 进入会话后通过 ACP 拉取历史（initialize + session/load）
  const startAcpLoad = useCallback(
    (hostId: string, sessionId: string) => {
      acpSessionIdRef.current = sessionId;
      acpLoadingRef.current = true;
      acpMsgSeqRef.current = 0;
      conventionsInjectedRef.current = false;
      chatMessagesRef.current = [];
      // 历史以 ACP 为准：清掉本地缓存消息，避免 id 体系冲突（same key）。
      stateApi.clearChat();
      // 乐观优先：先恢复上次的模型/配置选项缓存，网络慢时设置面板不全空。
      const cachedConfig = loadConfigCache(sessionId);
      if (cachedConfig.length) {
        stateApi.configOptions({
          modelRef: cachedConfig.find((i) => i.id === "model")?.currentValue || "",
          items: cachedConfig,
        });
      }
      stateApi.loadingHistory(true);
      markRequestStart();
      const t = tunnelRef.current;
      const initializeId = createMessageId();
      const loadId = createMessageId();
      t?.sendRaw(hostId, acpInitialize(initializeId));
      acpPendingRef.current.set(loadId, { kind: "load", hostId, sessionId });
      if (!t?.sendRaw(hostId, acpSessionLoad(loadId, sessionId))) {
        acpPendingRef.current.delete(loadId);
        acpLoadingRef.current = false;
        chatMessagesRef.current = [];
        stateApi.loadingHistory(false);
        stateApi.fail("会话历史请求发送失败");
        markRequestEnd();
      }
    },
    [stateApi, markRequestStart, markRequestEnd],
  );

  const handleMessage = useCallback((hostId: string, msg: InboundMessage) => {
    const raw = msg as unknown as Record<string, unknown>;
    const clientRequest = parseAcpClientRequest(JSON.stringify(msg), hostId);
    if (clientRequest && hostId === activeHostRef.current && clientRequest.sessionId === acpSessionIdRef.current) {
      stateApi.enqueueClientRequest(clientRequest);
      return;
    }
    // ACP session/update 通知
    if (raw.method === "session/update") {
      const parsed = parseAcpSessionUpdate(JSON.stringify(msg));
      if (parsed) applyAcpUpdate(hostId, parsed);
      return;
    }
    // ACP JSON-RPC 响应按请求 id 关联，避免 initialize/load/prompt 相互误判。
    if (raw.method === undefined && (raw.result !== undefined || raw.error !== undefined)) {
      const responseId = raw.id;
      const pending = typeof responseId === "string" ? acpPendingRef.current.get(responseId) : undefined;
      const current =
        pending?.hostId === hostId &&
        pending.hostId === activeHostRef.current &&
        pending.sessionId === acpSessionIdRef.current &&
        activeSessionRef.current?.id === pending.sessionId;
      if (!current) return;
      acpPendingRef.current.delete(responseId as string);
      if (raw.error) {
        const message = String((raw.error as Record<string, unknown>).message ?? "ACP 请求失败");
        if (pending.kind === "prompt") {
          stateApi.queuedFollowUpRemove(responseId as string);
          stateApi.steeringMessagesRemove(responseId as string);
          const remaining = [...acpPendingRef.current.values()].some(
            (p) => p.kind === "prompt" && p.sessionId === acpSessionIdRef.current,
          );
          if (!remaining) stateApi.streaming(false);
          clearPendingPrompt(true);
        } else {
          acpLoadingRef.current = false;
          stateApi.loadingHistory(false);
          markRequestEnd();
        }
        stateApi.fail(message);
        return;
      }
      const result = raw.result as Record<string, unknown> | undefined;
      if (!result) return;
      if (pending?.kind === "config") {
        // set_config_option 响应：用返回的 configOptions 更新 UI 当前值。
        const config = parseConfigOptions(result);
        if (config) {
          stateApi.configOptions(config);
          saveConfigCache(pending.sessionId, config.items);
        }
        return;
      }
      if (typeof result.stopReason === "string" && pending?.kind === "prompt") {
        // followUp 队列：本条回复完成，若还有排队中的 prompt，
        // 把“当前生成”切换到下一条，保证回复消息归属正确、不互相合并。
        stateApi.queuedFollowUpRemove(responseId as string);
        stateApi.steeringMessagesRemove(responseId as string);
        const next = [...acpPendingRef.current.entries()].find(
          ([, p]) => p.kind === "prompt" && p.sessionId === acpSessionIdRef.current,
        );
        if (next) {
          currentPromptIdRef.current = next[0];
        } else {
          currentPromptIdRef.current = "";
          clearPendingPrompt();
          stateApi.streaming(false);
        }
        return;
      }
      if (pending?.kind === "load") {
        // 历史已在 applyAcpUpdate 中实时合并，这里只结束 loading 并解析配置。
        acpLoadingRef.current = false;
        stateApi.loadingHistory(false);
        markRequestEnd();
        const config = parseConfigOptions(result);
        if (config) {
          stateApi.configOptions(config);
          saveConfigCache(pending.sessionId, config.items);
        }
        return;
      }
    }
    if (__DEV__) {
      if (msg.type === "models.list.result") console.log(`[lay] models.list.result host=${hostId} models=${msg.models.length}`);
      if (msg.type === "bridge.error") console.log(`[lay] bridge.error host=${hostId} code=${String((msg as { code?: unknown }).code ?? "")} msg=${String((msg as { message?: unknown }).message ?? "")}`);
      if (msg.type === "tunnel.ready") console.log(`[lay] tunnel.ready host=${hostId}`);
    }
    if (msg.type === "bridge.error") {
      const code = (msg as { code?: unknown }).code;
      if (code === "SESSION_NOT_RUNNING" && activeSessionRef.current) {
        stateApi.notice("会话已停止，正在自动恢复…");
        const sent = tunnelRef.current?.send(hostId, {
          type: "session.resume",
          id: createMessageId(),
          sessionId: activeSessionRef.current.id,
        });
        if (!sent) clearPendingPrompt();
        return;
      }
      const errorId = (msg as { id?: unknown }).id;
      if (typeof errorId === "string") {
        const pending = pendingFileReadsRef.current.get(errorId);
        if (pending) {
          pendingFileReadsRef.current.delete(errorId);
          const message = (msg as { message?: unknown }).message;
          pending.reject(new Error(typeof message === "string" ? message : "文件读取失败"));
        }
      }
    }
    if (msg.type === "file.content") {
      const pending = pendingFileReadsRef.current.get(msg.id);
      if (pending) {
        pendingFileReadsRef.current.delete(msg.id);
        pending.resolve(msg.content);
      }
    }
    if (msg.type !== "tunnel.ready") {
      const result = handleInbound(msg, hostId);
      stateApi.applyInbound(result.updates);
      for (const cmd of result.tunnelCmds) {
        if (cmd.type === "send") tunnelRef.current?.send(cmd.hostId, cmd.msg);
      }
    }
    if (msg.type === "bridge.error") {
      const pending = pendingPromptRef.current;
      const errorId = (msg as { id?: unknown }).id;
      if (pending && typeof errorId === "string" && errorId === pending.id) {
        clearPendingPrompt(true);
        stateApi.streaming(false);
        stateApi.notice("上一条消息发送失败，请重试");
      }
    }
    if (msg.type === "bridge.process_exit") {
      const active = activeSessionRef.current;
      if (active && activeHostRef.current === hostId) {
        clearAcpContext();
        clearPendingPrompt();
        stateApi.streaming(false);
        setSessionAttached(false);
        stateApi.notice("会话已停止，正在刷新项目…");
      }
    }
    if (msg.type === "tunnel.ready") {
      clearTimeout(disconnectNoticeTimerRef.current);
      stateApi.connected(hostId);
      stateApi.notice("");
      syncedProjectKeyRef.current.delete(hostId);
      tunnelRef.current?.send(hostId, { type: "projects.list", id: createMessageId() });
      tunnelRef.current?.send(hostId, { type: "models.list", id: createMessageId() });
    }
    if (
      msg.type === "session.created" ||
      msg.type === "session.resumed" ||
      msg.type === "session.attached"
    ) {
      const switchingSession =
        activeSessionRef.current?.id !== msg.session.id || activeHostRef.current !== hostId;
      activeSessionRef.current = msg.session;
      activeHostRef.current = hostId;
      directoryRef.current = msg.session.directory;
      if (msg.type === "session.created") {
        // 新创建的会话：进入后自动弹起设置面板选模型/配置。
        setAutoOpenSettings(true);
        markRequestEnd();
      }
      if (switchingSession) {
        clearPendingPrompt();
        clearAcpContext();
        stateApi.clearChat();
        const cached = loadChatCache(msg.session.id);
        if (activeSessionRef.current?.id === msg.session.id) stateApi.chatMessagesIfEmpty(cached);
      }
    }
    if (msg.type === "session.attached") {
      setSessionAttached(true);
      startAcpLoad(hostId, msg.session.id);
      const pendingPrompt = pendingPromptRef.current;
      if (pendingPrompt?.hostId === hostId && activeSessionRef.current) {
        stateApi.streaming(true, `${pendingPrompt.id}:reply`);
        const blocks: AcpContentBlock[] = [
          { type: "text", text: pendingPrompt.message },
          ...pendingPrompt.images.map(({ data, mimeType }): AcpContentBlock => ({
            type: "image",
            data,
            mimeType: mimeType || "image/jpeg",
          })),
        ];
        acpPendingRef.current.set(pendingPrompt.id, { kind: "prompt", hostId, sessionId: activeSessionRef.current.id });
        if (
          !tunnelRef.current?.sendRaw(
            hostId,
            acpPrompt(pendingPrompt.id, activeSessionRef.current.id, blocks),
          )
        ) {
          acpPendingRef.current.delete(pendingPrompt.id);
          clearPendingPrompt(true);
          stateApi.streaming(false);
          stateApi.notice("上一条消息发送失败，请重试");
        }
      }
    }
    if (msg.type === "bridge.process_exit") {
      const active = activeSessionRef.current;
      if (active && activeHostRef.current === hostId) {
        syncedProjectKeyRef.current.delete(hostId);
        tunnelRef.current?.send(hostId, { type: "projects.list", id: createMessageId() });
      }
    }
    const pendingSession = pendingSessionRef.current;
    const sessionToRestore =
      pendingSession?.hostId === hostId ? pendingSession.session : activeSessionRef.current;
    if (msg.type === "bridge.ready" && sessionToRestore && activeHostRef.current === hostId) {
      const restoring = pendingSession?.hostId === hostId;
      const attached = tunnelRef.current?.send(hostId, {
        type: restoring || !sessionToRestore.running ? "session.resume" : "session.attach",
        id: createMessageId(),
        sessionId: sessionToRestore.id,
      });
      if (attached) {
        activeHostRef.current = hostId;
        directoryRef.current = sessionToRestore.directory;
        pendingSessionRef.current = null;
      } else {
        stateApi.fail("设备已连接，但会话恢复失败，请重试");
      }
    }
    if (msg.type === "projects.list.result") {
      const projectKey = msg.projects
        .map((project) => project.id)
        .sort()
        .join(",");
      if (syncedProjectKeyRef.current.get(hostId) !== projectKey) {
        syncedProjectKeyRef.current.set(hostId, projectKey);
        for (const project of msg.projects) {
          tunnelRef.current?.send(hostId, {
            type: "sessions.list",
            id: createMessageId(),
            projectId: project.id,
          });
        }
      }
    }
    const pendingCreate = pendingCreateRef.current;
    if (msg.type === "bridge.ready" && pendingCreate?.hostId === hostId) {
      if (
        tunnelRef.current?.send(hostId, {
          type: "session.create",
          id: createMessageId(),
          projectId: pendingCreate.projectId,
          model: pendingCreate.agentId === "pi" ? pendingCreate.model : "",
          thinkingLevel: pendingCreate.agentId === "pi" ? pendingCreate.thinkingLevel : "",
          agentId: pendingCreate.agentId,
        })
      ) {
        activeHostRef.current = hostId;
        pendingCreateRef.current = null;
      } else {
        stateApi.fail("设备已连接，但新建会话失败，请重试");
      }
    }
  }, []);

  const refreshSessions = useCallback(() => {
    for (const hostId of hosts.connectedIds) {
      syncedProjectKeyRef.current.delete(hostId);
      tunnelRef.current?.send(hostId, { type: "projects.list", id: createMessageId() });
    }
  }, [hosts.connectedIds]);

  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onRefreshSessions = useCallback(() => {
    setRefreshingSessions(true);
    refreshSessions();
    clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => setRefreshingSessions(false), 1200);
  }, [refreshSessions]);


  const handleTunnelClose = useCallback((hostId: string, event: CloseEvent) => {
    setSessionAttached(false);
    const active = activeSessionRef.current;
    if (activeHostRef.current !== hostId || !active) {
      stateApi.disconnected(hostId);
      return;
    }

    pendingSessionRef.current = { session: active, hostId };
    const host = hostsRef.current.find((item) => item.id === hostId);
    if (!host?.online || !authRef.current.token) {
      stateApi.disconnected(hostId);
      stateApi.notice("设备已离线，恢复在线后将自动重连当前会话");
      return;
    }
    clearTimeout(reconnectTimerRef.current);
    clearTimeout(disconnectNoticeTimerRef.current);
    if (
      !pendingPromptRef.current &&
      (draftRef.current.input.trim() || draftRef.current.imageCount > 0)
    )
      return;
    reconnectTimerRef.current = setTimeout(() => {
      const endpoint = relayRef.current.url;
      tunnelRef.current?.reconnect(
        hostId,
        authRef.current.token,
        endpoint,
        relayBases(endpoint).ws,
      );
    }, 500);
    disconnectNoticeTimerRef.current = setTimeout(() => {
      if (tunnelRef.current?.isConnected(hostId)) return;
      stateApi.disconnected(hostId);
      const detail = event.reason || `连接关闭（${event.code}）`;
      stateApi.notice(`设备隧道断开：${detail}，仍在重连当前会话…`);
    }, 3000);
  }, []);

  const tunnel = useTunnel({
    onMessage: handleMessage,
    onError: () => {},
    onClose: handleTunnelClose,
  });
  tunnelRef.current = tunnel;

  const connectAllHosts = useCallback(
    (hostList: Host[], token: string, endpoint: string) => {
      const wsBase = relayBases(endpoint.trim().replace(/\/$/, "")).ws;
      for (const host of hostList) {
        if (host.online) tunnel.connect(host.id, token, endpoint, wsBase);
      }
    },
    [tunnel],
  );

  const refreshHosts = useCallback(
    async (token: string) => {
      try {
        const result = await api<{ hosts: Host[] }>(relay.url, "/v1/hosts", {
          headers: { Authorization: `Bearer ${token}` },
        });
        stateApi.hosts(result.hosts);
        connectAllHosts(result.hosts, token, relay.url);
        return result.hosts;
      } catch {
        return null;
      }
    },
    [relay.url, connectAllHosts],
  );

  const onRefreshProjects = useCallback(async () => {
    setRefreshingProjects(true);
    await refreshHosts(authRef.current.token);
    for (const hostId of hosts.connectedIds) {
      syncedProjectKeyRef.current.delete(hostId);
      tunnelRef.current?.send(hostId, { type: "projects.list", id: createMessageId() });
    }
    clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => setRefreshingProjects(false), 1200);
  }, [refreshHosts, hosts.connectedIds]);

  const restore = useCallback(async () => {
    try {
      const savedUrl = await loadEndpoint();
      const endpoint = savedUrl || DEFAULT_RELAY_URL;
      stateApi.relayUrl(endpoint);
      stateApi.biometric(false);
      stateApi.locked(false);
      const saved = DEVICE_QA_TOKEN || (await loadSession(false));
      if (!saved) {
        stateApi.configured();
        return;
      }
      const [me, result] = await Promise.all([
        api<{ user: ApiUser }>(endpoint, "/v1/auth/me", {
          headers: { Authorization: `Bearer ${saved}` },
        }),
        api<{ hosts: Host[] }>(endpoint, "/v1/hosts", {
          headers: { Authorization: `Bearer ${saved}` },
        }),
      ]);
      stateApi.authenticated(
        saved,
        { id: me.user.id, username: me.user.username, role: me.user.role },
        result.hosts,
      );
      connectAllHosts(result.hosts, saved, endpoint);
    } catch (error) {
      if (error instanceof Error && error.message === "valid session required") {
        await clearSession();
        stateApi.locked(false);
      }
      stateApi.configured();
    }
  }, [connectAllHosts]);

  useEffect(() => {
    restore();
    return () => {
      clearTimeout(pendingPromptTimerRef.current);
      tunnel.closeAll();
    };
  }, []);
  useEffect(() => {
    const timer = setInterval(() => {
      const token = authRef.current.token;
      const endpoint = relayRef.current.url;
      if (!token || !endpoint) return;
      const wsBase = relayBases(endpoint.trim().replace(/\/$/, "")).ws;
      for (const host of hostsRef.current) {
        if (host.online && !tunnel.isConnected(host.id)) {
          tunnel.connect(host.id, token, endpoint, wsBase);
        }
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [tunnel]);
  useEffect(() => {
    const sessionId = activeSessionRef.current?.id;
    if (!sessionId || chat.messages.length === 0) return;
    try {
      saveChatCache(sessionId, chat.messages);
    } catch {
      /* 非关键：缓存失败不影响使用 */
    }
  }, [chat.messages]);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") onRefreshSessions();
    });
    return () => subscription.remove();
  }, [onRefreshSessions]);

  const checkAppUpdate = useCallback(async () => {
    setCheckingUpdate(true);
    try {
      setAvailableUpdate(await checkForAppUpdate());
    } catch {
      stateApi.notice("暂时无法检查应用更新");
    } finally {
      setCheckingUpdate(false);
    }
  }, []);

  const installUpdate = useCallback(() => {
    if (!availableUpdate) return;
    stateApi.notice("正在打开浏览器下载…");
    installAppUpdate(availableUpdate).catch((error) => {
      stateApi.notice(error instanceof Error ? error.message : "下载或安装更新失败");
    });
  }, [availableUpdate]);

  useEffect(() => {
    if (auth.user) checkAppUpdate();
  }, [auth.user, checkAppUpdate]);

  const login = useCallback(async () => {
    try {
      await saveEndpoint(relay.url);
      addRelayHistory(relay.url);
      const result = await api<{ token: string; user: ApiUser }>(relay.url, "/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: auth.username, password: auth.password }),
      });
      await saveSession(result.token, auth.biometric);
      stateApi.authenticated(
        result.token,
        { id: result.user.id, username: result.user.username, role: result.user.role },
        [],
      );
      refreshHosts(result.token);
    } catch (error) {
      stateApi.fail(error instanceof Error ? error.message : "登录失败");
    }
  }, [relay.url, auth.username, auth.password, auth.biometric, refreshHosts]);

  const sendMessage = useCallback(
    (streamingBehavior?: "steer" | "followUp", explicitText?: string, existingId?: string) => {
      const body = (explicitText ?? chat.input).trim();
      const hostId = activeHostRef.current;
      if (!body && !chat.images.length) return;
      if (!hostId || !activeSessionRef.current) {
        stateApi.notice("消息未发送：当前会话没有关联设备");
        return;
      }
      // followUp（默认输入行为）：ACP 会话生成中发新消息由 agent 决定排队/拒绝；
      // 我们不再因上一条未完成而拒绝，交由 agent 处理并正确清理队列状态。
      // steer（插队）：先取消当前 turn（session/cancel），再发新消息。
      if (pendingPromptRef.current && streamingBehavior === "steer") {
        // 取消当前生成与排队中的消息，清空 pending，然后以新消息重发。
        clearPendingPrompt(true);
        if (tunnel.isConnected(hostId) && activeSessionRef.current) {
          tunnel.sendRaw(hostId, acpCancel(activeSessionRef.current.id));
        }
      }

      const message = body || "请查看附件图片。";
      // 历史里若已有注入痕迹，则 agent 已知约定，本轮不再重复注入；
      // 只有 Lay 触发且历史从未注入过才注入一次（作为独立 system 气泡）。
      const alreadyInjected = chatMessagesRef.current.some(
        (m) => m.role === "user" && m.text.startsWith("[Lay 客户端渲染约定]"),
      );
      const injectedConventions =
        !existingId && !alreadyInjected && !conventionsInjectedRef.current;
      if (injectedConventions) {
        conventionsInjectedRef.current = true;
      }
      // 发给 agent 的 prompt 文本：注入时带上约定前缀（agent 需要感知渲染约定）。
      const promptText = injectedConventions ? `${RENDER_CONVENTIONS}\n\n${message}` : message;
      // 用户消息也用会话级序号（与历史/回复一致），不再用随机 id。
      const id = existingId || `h-${++acpMsgSeqRef.current}`;
      const images = chat.images;
      pendingPromptRef.current = {
        hostId,
        id,
        message,
        images,
        optimistic: !existingId,
        streamingBehavior,
      };
      clearTimeout(pendingPromptTimerRef.current);
      pendingPromptTimerRef.current = setTimeout(() => {
        const pending = pendingPromptRef.current;
        if (pending && !tunnelRef.current?.isConnected(pending.hostId)) {
          clearPendingPrompt(true);
          stateApi.notice("上一条消息发送超时：设备未连接，请重试");
        }
      }, PROMPT_DELIVERY_TIMEOUT_MS);
      if (!existingId) {
        if (injectedConventions) {
          // 渲染约定作为独立完整宽度 system 气泡展示，用户消息保持干净。
          const systemMsg: ChatMessage = {
            id: `${id}:conventions`,
            role: "system",
            text: RENDER_CONVENTIONS,
          };
          chatMessagesRef.current = [...chatMessagesRef.current, systemMsg];
          stateApi.addMessage(systemMsg);
        }
        const optimistic: ChatMessage = {
          id,
          role: "user",
          text: message,
          images: images.map((image) => image.uri),
          injectedConventions,
        };
        chatMessagesRef.current = [...chatMessagesRef.current, optimistic];
        stateApi.addMessage(optimistic);
      }
      stateApi.chatInput(explicitText ? chat.input : "");
      stateApi.chatImages(explicitText ? chat.images : []);
      if (tunnel.isConnected(hostId) && sessionAttached && activeSessionRef.current) {
        // 回复消息 id 由 prompt 请求 id 稳定派生（依赖本轮请求 id，而非每次随机）。
        stateApi.streaming(true, `${id}:reply`);
        const blocks: AcpContentBlock[] = [
          { type: "text", text: promptText },
          ...images.map(({ data, mimeType }): AcpContentBlock => ({
            type: "image",
            data,
            mimeType: mimeType || "image/jpeg",
          })),
        ];
        acpPendingRef.current.set(id, { kind: "prompt", hostId, sessionId: activeSessionRef.current.id });
        currentPromptIdRef.current = id;
        if (tunnel.sendRaw(hostId, acpPrompt(id, activeSessionRef.current.id, blocks))) {
          if (streamingBehavior === "followUp" && !existingId) {
            // 排队中的用户消息：置灰 + 时钟标记，点击可调整为插队。
            stateApi.queuedFollowUpAdd(id);
          }
          stateApi.notice("消息正在送达…");
          return;
        }
        acpPendingRef.current.delete(id);
        stateApi.queuedFollowUpRemove(id);
        stateApi.steeringMessagesRemove(id);
        clearPendingPrompt(true);
        stateApi.streaming(false);
        stateApi.notice("上一条消息发送失败，请重试");
        return;
      }

      const host = hostsRef.current.find((item) => item.id === hostId);
      if (!host?.online) {
        stateApi.notice("消息已保留；设备恢复在线后将自动发送");
        return;
      }
      pendingSessionRef.current = { session: activeSessionRef.current, hostId };
      setSessionAttached(false);
      const endpoint = relayRef.current.url;
      tunnel.reconnect(hostId, authRef.current.token, endpoint, relayBases(endpoint).ws);
      stateApi.notice("正在恢复连接并发送消息…");
    },
    [chat, sessionAttached, tunnel],
  );

  const updateChatInput = useCallback((value: string) => {
    if (value) {
      clearTimeout(reconnectTimerRef.current);
      clearTimeout(disconnectNoticeTimerRef.current);
    }
    stateApi.chatInput(value);
  }, []);

  const pickImages = useCallback(async () => {
    if (chat.streaming) return;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
      selectionLimit: MAX_IMAGES,
      base64: true,
      quality: 0.55,
    });
    if (result.canceled) return;
    const next: PromptImage[] = result.assets.flatMap((asset) =>
      asset.base64 && asset.base64.length <= MAX_IMAGE_DATA
        ? [{ uri: asset.uri, data: asset.base64, mimeType: asset.mimeType || "image/jpeg" }]
        : [],
    );
    if (!next.length) {
      stateApi.notice("图片过大，请选择较小的图片");
      return;
    }
    stateApi.chatImages(next.slice(0, MAX_IMAGES));
  }, [chat.streaming]);

  useEffect(() => {
    if (!conn.notice) return;
    const timer = setTimeout(() => stateApi.notice(""), 2200);
    return () => clearTimeout(timer);
  }, [conn.notice]);

  const toggleBiometric = useCallback(async () => {
    const next = !auth.biometric;
    try {
      await saveBiometricLogin(next);
      await saveSession(auth.token, next);
      stateApi.biometric(next);
    } catch {
      await saveBiometricLogin(auth.biometric);
      stateApi.fail("无法更新指纹登录设置");
    }
  }, [auth.biometric, auth.token]);

  const logout = useCallback(async () => {
    tunnel.closeAll();
    await clearSession();
    stateApi.logout();
  }, [tunnel]);

  const renameHost = useCallback(
    async (host: Host, displayName: string) => {
      try {
        await api(relay.url, `/v1/hosts/${encodeURIComponent(host.id)}`, {
          method: "PATCH",
          headers: { Authorization: `Bearer ${auth.token}` },
          body: JSON.stringify({ displayName }),
        });
        await refreshHosts(auth.token);
      } catch (error) {
        stateApi.fail(error instanceof Error ? error.message : "设备重命名失败");
      }
    },
    [auth.token, relay.url, refreshHosts],
  );

  const removeHost = useCallback(
    async (host: Host) => {
      try {
        await api(relay.url, `/v1/hosts/${encodeURIComponent(host.id)}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${auth.token}` },
        });
        tunnel.disconnect(host.id);
        stateApi.applyInbound([
          (state) => {
            const slots = { ...state.hosts.slots };
            delete slots[host.id];
            return {
              ...state,
              hosts: {
                ...state.hosts,
                slots,
                connectedIds: state.hosts.connectedIds.filter((id) => id !== host.id),
                activeId: state.hosts.activeId === host.id ? "" : state.hosts.activeId,
              },
            };
          },
        ]);
        await refreshHosts(auth.token);
        stateApi.notice("设备已移除，可重新绑定");
      } catch (error) {
        stateApi.fail(error instanceof Error ? error.message : "移除设备失败");
      }
    },
    [relay.url, auth.token, tunnel, refreshHosts, stateApi],
  );
  const pairDevice = useCallback(async () => {
    try {
      await api(relay.url, "/v1/pairings/confirm", {
        method: "POST",
        headers: { Authorization: `Bearer ${auth.token}` },
        body: JSON.stringify({ userCode: relay.pairingCode, confirm: true }),
      });
      stateApi.pairingCode("");
      const before = hostsRef.current.length;
      const first = await refreshHosts(auth.token);
      if (!first || first.length <= before) {
        // host 记录在 connector 轮询到凭据后才创建，需等待其注册
        for (let i = 0; i < 10; i++) {
          await new Promise((resolve) => setTimeout(resolve, 3000));
          const list = await refreshHosts(auth.token);
          if (list && list.length > before) break;
        }
      }
      stateApi.notice("设备绑定成功");
    } catch {
      /* non-critical */
    }
  }, [relay.url, relay.pairingCode, auth.token, refreshHosts]);

  const openSession = useCallback(
    (s: Session, hostId: string) => {
      if (!hostId || !s.id) {
        stateApi.fail("无法打开会话");
        return;
      }
      const switchingSession =
        activeSessionRef.current?.id !== s.id || activeHostRef.current !== hostId;
      activeHostRef.current = hostId;
      directoryRef.current = s.directory;
      activeSessionRef.current = s;
      if (switchingSession) {
        clearPendingPrompt();
        clearAcpContext();
        stateApi.clearChat();
        const cached = loadChatCache(s.id);
        if (activeSessionRef.current?.id === s.id) stateApi.chatMessagesIfEmpty(cached);
      }
      if (!tunnel.isConnected(hostId)) {
        const host = hosts.list.find((item) => item.id === hostId);
        if (!host?.online) {
          stateApi.fail("设备当前离线，无法打开会话");
          return;
        }
        pendingSessionRef.current = { session: s, hostId };
        tunnel.connect(hostId, auth.token, relay.url, relayBases(relay.url).ws);
        stateApi.notice("正在重连设备并打开会话");
        return;
      }
      if (
        !tunnel.send(hostId, {
          type: s.running ? "session.attach" : "session.resume",
          id: createMessageId(),
          sessionId: s.id,
        })
      ) {
        stateApi.fail("会话连接失败，请重试");
      }
    },
    [auth.token, hosts.list, relay.url, tunnel],
  );

  const sendCreateSession = useCallback(
    (projectId: string, hostId: string, model: string, thinkingLevel: ThinkingLevel, agentId: string) => {
      // 非 pi agent 的模型/思考强度列表创建前未知（ACP 无此 API），
      // 创建时用其默认值；创建后从 session/new 的 configOptions 读取再切换。
      const isPi = agentId === "pi";
      const message = {
        type: "session.create" as const,
        id: createMessageId(),
        projectId,
        model: isPi ? model : "",
        thinkingLevel: (isPi ? thinkingLevel : "") as ThinkingLevel | "",
        agentId,
      };
      // 进入创建中状态：清空当前会话，避免显示上一个会话内容。
      activeSessionRef.current = null;
      activeHostRef.current = hostId;
      clearAcpContext();
      stateApi.clearChat();
      stateApi.openChat();
      stateApi.loadingHistory(true);
      markRequestStart();
      if (tunnel.send(hostId, message)) {
        return true;
      }
      markRequestEnd();
      const host = hosts.list.find((item) => item.id === hostId);
      if (!host?.online) {
        stateApi.fail("设备当前离线，无法新建会话");
        return false;
      }
      // 先进入会话页（显示创建中），后台连接并创建。
      pendingCreateRef.current = { projectId, hostId, model, thinkingLevel, agentId };
      tunnel.connect(hostId, auth.token, relay.url, relayBases(relay.url).ws);
      stateApi.notice("正在连接设备并创建会话");
      return true;
    },
    [auth.token, hosts.list, relay.url, tunnel, markRequestStart, markRequestEnd],
  );

  const createSession = useCallback(
    (projectId: string, hostId: string) => {
      const slot = hosts.slots[hostId];
      if (session.creatingProjectId !== projectId) {
        const selected =
          slot?.defaultModel ||
          (slot?.models[0] ? `${slot.models[0].provider}/${slot.models[0].id}` : "");
        stateApi.creationModel(selected);
        stateApi.creationAgent("pi");
        stateApi.creatingProject(projectId);
        return;
      }
      if (sendCreateSession(projectId, hostId, session.creationModel, session.creationThinkingLevel, session.creationAgentId)) {
        stateApi.creatingProject("");
      }
    },
    [hosts.slots, sendCreateSession, session.creationModel, session.creationThinkingLevel, session.creationAgentId, session.creatingProjectId],
  );

  const archiveSession = useCallback(
    (item: Session) => {
      if (
        !item.hostId ||
        !tunnel.send(item.hostId, {
          type: "session.archive",
          id: createMessageId(),
          sessionId: item.id,
        })
      ) {
        stateApi.fail("无法归档会话：设备连接已断开");
      }
    },
    [tunnel],
  );

  const unarchiveSession = useCallback(
    (item: Session) => {
      if (
        !item.hostId ||
        !tunnel.send(item.hostId, {
          type: "session.unarchive",
          id: createMessageId(),
          sessionId: item.id,
        })
      ) {
        stateApi.fail("无法取消归档：设备连接已断开");
      }
    },
    [tunnel],
  );

  const stopSession = useCallback(
    (item: Session) => {
      if (
        !item.hostId ||
        !tunnel.send(item.hostId, {
          type: "session.stop",
          id: createMessageId(),
          sessionId: item.id,
        })
      ) {
        stateApi.fail("无法停止会话：设备连接已断开");
      }
    },
    [tunnel],
  );

  const deleteSession = useCallback(
    (item: Session) => {
      if (
        !item.hostId ||
        !tunnel.send(item.hostId, {
          type: "session.delete",
          id: createMessageId(),
          sessionId: item.id,
        })
      ) {
        stateApi.fail("无法删除会话：设备连接已断开");
      }
    },
    [tunnel],
  );

  // 通用会话配置项（model / thinkingLevel / thought_level / effort / mode / agent ...），
  // 按 configOptions 实际返回的 id 发送，覆盖 Pi / Claude / Codex。
  const selectChatConfig = useCallback(
    (configId: string, value: string) => {
      const hostId = activeHostRef.current;
      const sessionId = activeSessionRef.current?.id;
      if (__DEV__) console.log(`[lay] selectConfig`, configId, value, "host=", hostId, "sid=", sessionId);
      if (!hostId || !sessionId) return;
      const id = createMessageId();
      // 登记 pending，响应到达时据此更新 UI 的 currentValue。
      acpPendingRef.current.set(id, { kind: "config", hostId, sessionId });
      if (!tunnelRef.current?.sendRaw(hostId, acpSetConfigOption(id, sessionId, configId, value))) {
        acpPendingRef.current.delete(id);
        stateApi.fail("设置更新失败：设备连接已断开");
      }
    },
    [stateApi],
  );

  const addProject = useCallback(
    (hostId: string) => {
      if (!session.projectDirectory.trim()) return;
      if (
        !tunnel.send(hostId, {
          type: "project.add",
          id: createMessageId(),
          name: session.projectName.trim(),
          directory: session.projectDirectory.trim(),
        })
      ) {
        stateApi.fail("设备连接已断开，无法添加项目");
      }
    },
    [session.projectDirectory, session.projectName, tunnel],
  );

  // merge all slots into flat lists for display
  const allProjects = useMemo(() => {
    const result: (Project & { hostId: string })[] = [];
    for (const [hostId, slot] of Object.entries(hosts.slots)) {
      for (const p of slot.projects) result.push({ ...p, hostId });
    }
    return result;
  }, [hosts.slots]);

  const allSessions = useMemo(() => {
    const result: (Session & { hostId: string })[] = [];
    for (const [hostId, slot] of Object.entries(hosts.slots)) {
      for (const s of slot.sessions) result.push({ ...s, hostId });
    }
    return result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [hosts.slots]);

  const modelsByHost = useMemo(() => {
    const result: Record<string, ModelOption[]> = {};
    for (const [hostId, slot] of Object.entries(hosts.slots)) {
      result[hostId] = slot.models;
    }
    return result;
  }, [hosts.slots]);

  const availableAgents = useMemo(() => {
    const seen = new Set<string>();
    return chat.availableAgents.reduce<typeof chat.availableAgents>((result, agent) => {
      const id =
        agent.id === "pi-acp"
          ? "pi"
          : agent.id === "codex-acp"
            ? "codex"
            : agent.id === "claude-acp"
              ? "claude"
              : agent.id;
      if (seen.has(id)) return result;
      seen.add(id);
      result.push({ ...agent, id, name: id === "pi" ? "Pi" : id === "codex" ? "Codex" : id === "claude" ? "Claude" : agent.name });
      return result;
    }, []);
  }, [chat.availableAgents]);

  const sessionCountByHost = useMemo(() => {
    const result: Record<string, number> = {};
    for (const session of allSessions) {
      if (session.hostId) result[session.hostId] = (result[session.hostId] || 0) + 1;
    }
    return result;
  }, [allSessions]);

  const colors = useMemo(
    () => makePalettes(ui.themeColor, ui.themeCustomColor)[ui.theme],
    [ui.theme, ui.themeColor, ui.themeCustomColor],
  );

  // 任一已连接设备尚未完成首次 projects/sessions 同步时，列表页显示加载中
  const listSyncing = hosts.connectedIds.some((id) => !hosts.slots[id]?.synced);

  // --- render ---

  const noticeToast = conn.notice ? (
    <View
      style={[
        styles.toast,
        {
          backgroundColor: colors.warningBackground,
          top: insets.top + 72,
        },
      ]}
      pointerEvents="box-none"
    >
      <Text style={[styles.toastText, { color: colors.error }]} numberOfLines={2}>
        {conn.notice}
      </Text>
      <Pressable onPress={() => stateApi.notice("")} hitSlop={8} accessibilityLabel="关闭提示">
        <X color={colors.error} size={16} />
      </Pressable>
    </View>
  ) : null;

  const syncBar = conn.syncing && !chat.loadingHistory ? (
    <View style={[styles.syncBar, { backgroundColor: colors.accent }]} pointerEvents="none">
      <Text style={styles.syncBarText}>正在同步…</Text>
    </View>
  ) : null;

  if (!auth.configured) {
    return (
      <ColorContext.Provider value={colors}>
        <SafeAreaView style={[styles.center, { backgroundColor: colors.background }]}>
          <LoadingDots label="正在恢复工作区" />
        </SafeAreaView>
      </ColorContext.Provider>
    );
  }

  if (!auth.user) {
    return (
      <ColorContext.Provider value={colors}>
        <Login
          locked={auth.locked}
          relayUrl={relay.url}
          username={auth.username}
          password={auth.password}
          onRelayChange={stateApi.relayUrl}
          onUsernameChange={stateApi.username}
          onPasswordChange={stateApi.password}
          onLogin={login}
          onUnlock={restore}
        />
        {noticeToast}
      </ColorContext.Provider>
    );
  }

  const navItems = pages.map((item) => {
    const selected = nav.page === item.page;
    return (
      <Pressable
        key={item.page}
        style={styles.navItem}
        onPress={() => stateApi.page(item.page)}
        accessibilityLabel={item.label}
      >
        <item.icon
          size={20}
          color={selected ? colors.accent : colors.muted}
          strokeWidth={selected ? 2.2 : 1.8}
        />
        <Text
          style={[
            styles.navText,
            { color: selected ? colors.accent : colors.muted },
            selected && styles.navTextSelected,
          ]}
        >
          {item.label}
        </Text>
      </Pressable>
    );
  });

  const navigation = wide ? (
    <View style={[styles.sideNav, { borderColor: colors.border, backgroundColor: colors.surface }]}>
      <Text style={[styles.brand, { color: colors.text }]}>Lay</Text>
      {navItems}
    </View>
  ) : (
    <View
      style={[
        styles.bottomNav,
        {
          borderColor: colors.border,
          backgroundColor: colors.background,
          height: 58 + insets.bottom,
          paddingBottom: insets.bottom,
        },
      ]}
    >
      {navItems}
    </View>
  );

  return (
    <ColorContext.Provider value={colors}>
      {nav.chatOpen ? (
        <Animated.View style={styles.safe} entering={SlideInRight.duration(260).springify()}>
        <SafeAreaView
          style={[styles.safe, { backgroundColor: colors.background }]}
        >
          <StatusBar style={ui.theme === "dark" ? "light" : "dark"} />
          <Chat
            connected={Boolean(activeHostRef.current && tunnel.isConnected(activeHostRef.current))}
            sessionAttached={sessionAttached}
            streaming={chat.streaming}
            streamKey={chat.streamKey}
            directory={directoryRef.current}
            sessionId={activeSessionRef.current?.id || ""}
            messages={chat.messages}
            input={chat.input}
            images={chat.images}
            listRef={listRef}
            onBack={stateApi.closeChat}
            onInputChange={updateChatInput}
            onPickImage={pickImages}
            onRemoveImage={(uri) =>
              stateApi.chatImages(chat.images.filter((img) => img.uri !== uri))
            }
            onSend={sendMessage}
            onStop={() =>
              activeHostRef.current &&
              activeSessionRef.current &&
              tunnel.sendRaw(
                activeHostRef.current,
                acpCancel(activeSessionRef.current.id),
              )
            }
            onInsertMessage={(message) => {
              // 调整方向：排队 → 插队（闪电标记，直到发送出去）。
              stateApi.queuedFollowUpRemove(message.id);
              stateApi.steeringMessagesAdd(message.id);
              sendMessage("steer", message.text, message.id);
            }}
            onEditMessage={(message) => {
              // reedit：把消息回写到输入框；若该条尚未完成（乐观/排队中）则移除，
              // 编辑后重新发送。
              stateApi.chatInput(message.text);
              if (message.images?.length) {
                const matched = chat.images.filter((img) => message.images?.includes(img.uri));
                stateApi.chatImages(matched);
              }
              if (pendingPromptRef.current?.id === message.id) {
                clearPendingPrompt(true);
                stateApi.streaming(false);
              } else {
                stateApi.removeMessage(message.id);
              }
            }}
            onFetchRemote={fetchRemoteHtml}
            queuedFollowUp={chat.queuedFollowUp}
            steeringMessages={chat.steeringMessages}
            model={chat.model}
            thinkingLevel={chat.thinkingLevel}
            configOptions={chat.configOptions}
            loadingHistory={chat.loadingHistory}
            onSelectConfig={selectChatConfig}
            autoOpenSettings={autoOpenSettings}
          />
          {Object.values(chat.clientRequests)[0] ? (
            <AcpRequestPanel
              request={Object.values(chat.clientRequests)[0]}
              onRespond={(result) => {
                const request = Object.values(chat.clientRequests)[0];
                if (!request) return;
                const sent = tunnel.sendRaw(request.hostId, acpResponse(request.id, result));
                if (sent) {
                  stateApi.removeClientRequest(request.id);
                } else {
                  stateApi.notice("回复发送失败，请重试");
                }
              }}
            />
          ) : null}
        </SafeAreaView>
        </Animated.View>
      ) : (
        <View style={[styles.safe, { backgroundColor: colors.background }]}>
          <StatusBar style={ui.theme === "dark" ? "light" : "dark"} />
          <View style={[styles.shell, !wide && styles.mobileShell]}>
            <View
              style={[
                styles.content,
                !wide && styles.mobileContent,
                !wide && { paddingBottom: 58 + insets.bottom },
              ]}
            >
              {nav.page === "projects" && (
                <Animated.View key="projects" entering={FadeIn.duration(200)} style={styles.pageFill}>
                <Projects
                  hosts={hosts.list}
                  connectedIds={hosts.connectedIds}
                  projects={allProjects}
                  sessionCountByHost={sessionCountByHost}
                  name={session.projectName}
                  directory={session.projectDirectory}
                  onNameChange={stateApi.projectName}
                  onDirectoryChange={stateApi.projectDirectory}
                  onAdd={addProject}
                  onCreate={(projectId) => {
                    const project = allProjects.find((item) => item.id === projectId);
                    if (!project?.hostId) {
                      stateApi.fail("未找到项目所属设备，无法新建会话");
                      return;
                    }
                    createSession(project.id, project.hostId);
                  }}
                  onOpenSessions={(project) => {
                    stateApi.deviceFilter(project.hostId);
                    stateApi.projectFilter(project.id);
                    stateApi.page("sessions");
                  }}
                  creatingProjectId={session.creatingProjectId}
                  availableAgents={availableAgents}
                  selectedAgentId={session.creationAgentId}
                  onSelectAgent={stateApi.creationAgent}
                  onCancelCreate={() => stateApi.creatingProject("")}
                  refreshing={refreshingProjects}
                  onRefresh={onRefreshProjects}
                  syncing={listSyncing}
                />
                </Animated.View>
              )}
              {nav.page === "sessions" && (
                <Animated.View key="sessions" entering={FadeIn.duration(200)} style={styles.pageFill}>
                <Sessions
                  hosts={hosts.list}
                  projects={allProjects}
                  sessions={allSessions}
                  deviceFilter={session.deviceFilter}
                  projectFilter={session.projectFilter}
                  onDeviceFilter={stateApi.deviceFilter}
                  onProjectFilter={stateApi.projectFilter}
                  onOpen={(s) => openSession(s, s.hostId!)}
                  onArchive={archiveSession}
                  onUnarchive={unarchiveSession}
                  onStop={stopSession}
                  onDelete={deleteSession}
                  onRefresh={onRefreshSessions}
                  syncing={listSyncing}
                />
                </Animated.View>
              )}
              {nav.page === "me" && (
                <Animated.View key="me" entering={FadeIn.duration(200)} style={styles.pageFill}>
                <Me
                  user={auth.user!}
                  hosts={hosts.list}
                  connectedIds={hosts.connectedIds}
                  relayUrl={relay.url}
                  pairingCode={relay.pairingCode}
                  biometric={auth.biometric}
                  dark={ui.theme === "dark"}
                  appVersion={appVersion}
                  appBuild={appBuild}
                  availableUpdate={availableUpdate?.version || null}
                  checkingUpdate={checkingUpdate}
                  onCheckUpdate={checkAppUpdate}
                  onInstallUpdate={installUpdate}
                  onPairingChange={stateApi.pairingCode}
                  onRelayChange={stateApi.relayUrl}
                  onThemeToggle={stateApi.toggleTheme}
                  themeColor={ui.themeColor}
                  themeCustomColor={ui.themeCustomColor}
                  onThemeColorChange={stateApi.setThemeColor}
                  onBiometricToggle={toggleBiometric}
                  onLogout={logout}
                  onPair={pairDevice}
                  onRenameHost={renameHost}
                  onRemoveHost={removeHost}
                  refreshing={refreshingProjects}
                  onRefresh={onRefreshProjects}
                />
                </Animated.View>
              )}
            </View>
            {!wide && navigation}
          </View>
        </View>
      )}
      {noticeToast}
      {syncBar}
    </ColorContext.Provider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  shell: { flex: 1, flexDirection: "row" },
  mobileShell: { flexDirection: "column", position: "relative" },
  mobileContent: { paddingBottom: 72 },
  content: { flex: 1 },
  pageFill: { flex: 1 },
  center: { flex: 1, justifyContent: "center", alignItems: "center" },
  sideNav: { width: 150, borderRightWidth: StyleSheet.hairlineWidth, padding: 12, gap: 8 },
  bottomNav: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 58,
    flexDirection: "row",
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  brand: { fontSize: 21, fontWeight: "800", marginBottom: 18 },
  navItem: { flex: 1, minHeight: 54, alignItems: "center", justifyContent: "center", gap: 2 },
  navText: { fontSize: 11, fontWeight: "500" },
  navTextSelected: { fontWeight: "800" },
  toast: {
    position: "absolute",
    left: 14,
    right: 14,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  toastText: { flex: 1, fontSize: 12, lineHeight: 17, fontWeight: "600" },
  syncBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingVertical: 3,
    alignItems: "center",
    zIndex: 20,
  },
  syncBarText: { color: "#fff", fontSize: 10, fontWeight: "700" },
});
