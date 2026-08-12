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

import { loadChatCache, saveChatCache } from "./src/chat-cache";
import {
  appBuild,
  appVersion,
  checkForAppUpdate,
  installAppUpdate,
  type AppUpdate,
} from "./src/app-update";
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
  acpInitialize,
  acpPrompt,
  acpSessionLoad,
  acpSetConfigOption,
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
import { ColorContext, palettes } from "./src/theme";
import {
  clearSession,
  loadEndpoint,
  loadSession,
  saveBiometricLogin,
  saveEndpoint,
  saveSession,
} from "./src/session";

const DEFAULT_RELAY_URL = process.env.EXPO_PUBLIC_RELAY_URL || "http://relay.example.com:8080";
const MAX_IMAGES = 2;
const MAX_IMAGE_DATA = 256 * 1024;
const PROMPT_DELIVERY_TIMEOUT_MS = 60_000;
const DEVICE_QA_TOKEN = process.env.EXPO_PUBLIC_LAY_DEVICE_QA_TOKEN || "";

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
  } | null>(null);
  const pendingPromptRef = useRef<{
    hostId: string;
    id: string;
    message: string;
    images: PromptImage[];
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
  const [refreshingSessions, setRefreshingSessions] = useState(false);
  const [refreshingProjects, setRefreshingProjects] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<AppUpdate | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const acpHistoryRef = useRef<ChatMessage[]>([]);
  const acpLoadingRef = useRef(false);
  const acpSessionIdRef = useRef("");
  authRef.current = auth;
  relayRef.current = relay;
  hostsRef.current = hosts.list;
  draftRef.current = { input: chat.input, imageCount: chat.images.length };

  const clearPendingPrompt = useCallback((restoreText = false) => {
    const pending = pendingPromptRef.current;
    if (pending && restoreText && pending.message && !pending.images.length) {
      stateApi.chatInput(pending.message);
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
      if (acpLoadingRef.current) {
        acpHistoryRef.current = acpHistoryMerge(acpHistoryRef.current, update);
        stateApi.chatMessages([...acpHistoryRef.current]);
        return;
      }
      if (update.sessionUpdate === "agent_message_chunk") stateApi.appendDelta(update.text, false);
      else if (update.sessionUpdate === "agent_thought_chunk") stateApi.appendDelta(update.text, true);
      else if (update.sessionUpdate === "tool_call")
        stateApi.appendToolCall({
          toolCallId: update.toolCallId,
          toolName: update.title || "tool",
          input: {},
        });
      else if (update.sessionUpdate === "config_option_update")
        stateApi.configUpdate(update.configId, update.value);
    },
    [stateApi],
  );

  // 进入会话后通过 ACP 拉取历史（initialize + session/load）
  const startAcpLoad = useCallback(
    (hostId: string, sessionId: string) => {
      acpSessionIdRef.current = sessionId;
      acpLoadingRef.current = true;
      acpHistoryRef.current = [];
      stateApi.loadingHistory(true);
      const t = tunnelRef.current;
      t?.sendRaw(hostId, acpInitialize(createMessageId()));
      t?.sendRaw(hostId, acpSessionLoad(createMessageId(), sessionId));
    },
    [stateApi],
  );

  const handleMessage = useCallback((hostId: string, msg: InboundMessage) => {
    const raw = msg as unknown as Record<string, unknown>;
    // ACP session/update 通知
    if (raw.method === "session/update") {
      const parsed = parseAcpSessionUpdate(JSON.stringify(msg));
      if (parsed) applyAcpUpdate(hostId, parsed);
      return;
    }
    // ACP 响应（result）
    if (raw.method === undefined && typeof raw.result === "object" && raw.result !== null) {
      const result = raw.result as Record<string, unknown>;
      if (typeof result.stopReason === "string") {
        stateApi.streaming(false);
        return;
      }
      if (result.sessionId !== undefined) {
        // session/load 完成：应用已回放的历史与配置选项
        acpLoadingRef.current = false;
        stateApi.chatMessages([...acpHistoryRef.current]);
        acpHistoryRef.current = [];
        stateApi.loadingHistory(false);
        const config = parseConfigOptions(result);
        if (config) stateApi.configOptions(config);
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
        stateApi.notice("上一条消息发送失败，请重试");
      }
    }
    if (msg.type === "bridge.process_exit") {
      clearPendingPrompt();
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
      const switchingSession = activeSessionRef.current?.id !== msg.session.id;
      activeSessionRef.current = msg.session;
      activeHostRef.current = hostId;
      directoryRef.current = msg.session.directory;
      if (switchingSession) {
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
        stateApi.streaming(true);
        const blocks: AcpContentBlock[] = [
          { type: "text", text: pendingPrompt.message },
          ...pendingPrompt.images.map(({ data, mimeType }): AcpContentBlock => ({
            type: "image",
            data,
            mimeType: mimeType || "image/jpeg",
          })),
        ];
        if (
          !tunnelRef.current?.sendRaw(
            hostId,
            acpPrompt(pendingPrompt.id, activeSessionRef.current.id, blocks),
          )
        ) {
          clearPendingPrompt(true);
          stateApi.streaming(false);
          stateApi.notice("上一条消息发送失败，请重试");
        }
      }
    }
    if (msg.type === "prompt.accepted") {
      if (pendingPromptRef.current?.id === msg.id && pendingPromptRef.current.hostId === hostId) {
        clearPendingPrompt();
      }
      stateApi.notice("");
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
          model: pendingCreate.model,
          thinkingLevel: pendingCreate.thinkingLevel,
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
    stateApi.notice("正在下载更新…");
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
      if (pendingPromptRef.current) {
        stateApi.notice("上一条消息仍在等待送达 Pi");
        return;
      }

      const message = body || "请查看附件图片。";
      const id = existingId || createMessageId();
      const images = chat.images;
      pendingPromptRef.current = { hostId, id, message, images, streamingBehavior };
      clearTimeout(pendingPromptTimerRef.current);
      pendingPromptTimerRef.current = setTimeout(() => {
        const pending = pendingPromptRef.current;
        if (pending && !tunnelRef.current?.isConnected(pending.hostId)) {
          clearPendingPrompt(true);
          stateApi.notice("上一条消息发送超时：设备未连接，请重试");
        }
      }, PROMPT_DELIVERY_TIMEOUT_MS);
      if (!existingId) {
        stateApi.addMessage({
          id,
          role: "user",
          text: message,
          images: images.map((image) => image.uri),
        });
      }
      stateApi.chatInput(explicitText ? chat.input : "");
      stateApi.chatImages(explicitText ? chat.images : []);
      if (tunnel.isConnected(hostId) && sessionAttached && activeSessionRef.current) {
        stateApi.streaming(true);
        const blocks: AcpContentBlock[] = [
          { type: "text", text: message },
          ...images.map(({ data, mimeType }): AcpContentBlock => ({
            type: "image",
            data,
            mimeType: mimeType || "image/jpeg",
          })),
        ];
        if (tunnel.sendRaw(hostId, acpPrompt(id, activeSessionRef.current.id, blocks))) {
          stateApi.notice("消息正在送达…");
          return;
        }
        stateApi.streaming(false);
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
      const switchingSession = activeSessionRef.current?.id !== s.id;
      activeHostRef.current = hostId;
      directoryRef.current = s.directory;
      activeSessionRef.current = s;
      if (switchingSession) {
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
    (projectId: string, hostId: string, model: string, thinkingLevel: ThinkingLevel) => {
      const message = {
        type: "session.create" as const,
        id: createMessageId(),
        projectId,
        model,
        thinkingLevel,
      };
      if (tunnel.send(hostId, message)) {
        activeHostRef.current = hostId;
        return true;
      }
      const host = hosts.list.find((item) => item.id === hostId);
      if (!host?.online) {
        stateApi.fail("设备当前离线，无法新建会话");
        return false;
      }
      pendingCreateRef.current = { projectId, hostId, model, thinkingLevel };
      tunnel.connect(hostId, auth.token, relay.url, relayBases(relay.url).ws);
      stateApi.notice("正在重连设备并新建会话");
      return true;
    },
    [auth.token, hosts.list, relay.url, tunnel],
  );

  const createSession = useCallback(
    (projectId: string, hostId: string) => {
      const slot = hosts.slots[hostId];
      if (session.creatingProjectId !== projectId) {
        const selected =
          slot?.defaultModel ||
          (slot?.models[0] ? `${slot.models[0].provider}/${slot.models[0].id}` : "");
        stateApi.creationModel(selected);
        stateApi.creatingProject(projectId);
        return;
      }
      if (sendCreateSession(projectId, hostId, session.creationModel, session.creationThinkingLevel)) {
        stateApi.creatingProject("");
      }
    },
    [hosts.slots, sendCreateSession, session.creationModel, session.creationThinkingLevel, session.creatingProjectId],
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

  const selectChatModel = useCallback(
    (model: string) => {
      const hostId = activeHostRef.current;
      const sessionId = activeSessionRef.current?.id;
      if (!hostId || !sessionId) return;
      if (!tunnelRef.current?.sendRaw(hostId, acpSetConfigOption(createMessageId(), sessionId, "model", model))) {
        stateApi.fail("模型切换失败：设备连接已断开");
      }
    },
    [tunnelRef],
  );

  const selectThinkingLevel = useCallback(
    (level: ThinkingLevel) => {
      const hostId = activeHostRef.current;
      const sessionId = activeSessionRef.current?.id;
      if (!hostId || !sessionId) return;
      if (!tunnelRef.current?.sendRaw(hostId, acpSetConfigOption(createMessageId(), sessionId, "thinkingLevel", level))) {
        stateApi.fail("思考强度更新失败：设备连接已断开");
      }
    },
    [tunnelRef],
  );

  const compactContext = useCallback(() => {
    if (chat.streaming || chat.compacting) return;
    if (!tunnel.send(activeHostRef.current, { type: "compact", id: createMessageId() })) {
      stateApi.fail("上下文压缩失败：设备连接已断开");
      return;
    }
    stateApi.chatCompacting(true);
    stateApi.notice("正在压缩上下文");
  }, [chat.compacting, chat.streaming, tunnel]);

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

  const sessionCountByHost = useMemo(() => {
    const result: Record<string, number> = {};
    for (const session of allSessions) {
      if (session.hostId) result[session.hostId] = (result[session.hostId] || 0) + 1;
    }
    return result;
  }, [allSessions]);

  const colors = palettes[ui.theme];

  // 任一已连接设备尚未完成首次 projects/sessions 同步时，列表页显示加载中
  const listSyncing = hosts.connectedIds.some((id) => !hosts.slots[id]?.synced);

  // --- render ---

  const noticeToast = conn.notice ? (
    <View
      style={[styles.toast, { backgroundColor: colors.warningBackground, top: insets.top + 12 }]}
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
        <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
          <StatusBar style={ui.theme === "dark" ? "light" : "dark"} />
          <Chat
            connected={Boolean(activeHostRef.current && tunnel.isConnected(activeHostRef.current))}
            sessionAttached={sessionAttached}
            streaming={chat.streaming}
            streamKey={chat.streamKey}
            directory={directoryRef.current}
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
            onInsertMessage={(message) => sendMessage("steer", message.text, message.id)}
            onFetchRemote={fetchRemoteHtml}
            queuedSteering={chat.queuedSteering}
            queuedFollowUp={chat.queuedFollowUp}
            model={chat.model}
            thinkingLevel={chat.thinkingLevel}
            models={chat.availableModels}
            thinkingLevels={chat.availableThinkingLevels}
            contextUsage={chat.contextUsage}
            compacting={chat.compacting}
            loadingHistory={chat.loadingHistory}
            onSelectModel={selectChatModel}
            onSelectThinkingLevel={selectThinkingLevel}
            onCompact={compactContext}
          />
        </SafeAreaView>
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
                  models={
                    hosts.slots[
                      allProjects.find((item) => item.id === session.creatingProjectId)?.hostId ||
                        ""
                    ]?.models || []
                  }
                  selectedModel={session.creationModel}
                  selectedThinkingLevel={session.creationThinkingLevel}
                  onSelectModel={stateApi.creationModel}
                  onSelectThinkingLevel={stateApi.creationThinking}
                  onCancelCreate={() => stateApi.creatingProject("")}
                  refreshing={refreshingProjects}
                  onRefresh={onRefreshProjects}
                  syncing={listSyncing}
                />
              )}
              {nav.page === "sessions" && (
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
              )}
              {nav.page === "me" && (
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
                  onBiometricToggle={toggleBiometric}
                  onLogout={logout}
                  onPair={pairDevice}
                  onRenameHost={renameHost}
                  onRemoveHost={removeHost}
                  refreshing={refreshingProjects}
                  onRefresh={onRefreshProjects}
                />
              )}
            </View>
            {!wide && navigation}
          </View>
        </View>
      )}
      {noticeToast}
    </ColorContext.Provider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  shell: { flex: 1, flexDirection: "row" },
  mobileShell: { flexDirection: "column", position: "relative" },
  mobileContent: { paddingBottom: 72 },
  content: { flex: 1 },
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
});
