import * as ImagePicker from "expo-image-picker";
import { StatusBar } from "expo-status-bar";
import {
  FolderKanban,
  PanelsTopLeft,
  UserRound,
} from "lucide-react-native";
import { useCallback, useEffect, useReducer, useRef } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Chat } from "./src/components/Chat";
import { Header } from "./src/components/Header";
import { Login } from "./src/components/Login";
import { Me } from "./src/components/Me";
import { Projects } from "./src/components/Projects";
import { Sessions } from "./src/components/Sessions";
import type { InboundMessage } from "./src/domain/protocol";
import type { ChatMessage, Host, Page, PromptImage, Session } from "./src/domain/types";
import {
  appReducer,
  createInitialState,
  createMessageId,
} from "./src/hooks/useAppState";
import { useTunnel } from "./src/hooks/useTunnel";
import { api, relayBases, type User as ApiUser } from "./src/api";
import {
  clearSession,
  hasSavedSession,
  loadBiometricLogin,
  loadEndpoint,
  loadSession,
  saveBiometricLogin,
  saveEndpoint,
  saveSession,
} from "./src/session";

const DEFAULT_RELAY_URL = process.env.EXPO_PUBLIC_RELAY_URL || "http://relay.example.com:8080";
const MAX_IMAGES = 2;
const MAX_IMAGE_DATA = 256 * 1024;

const pages: Array<{ page: Page; label: string }> = [
  { page: "projects", label: "项目" },
  { page: "sessions", label: "会话" },
  { page: "me", label: "我的" },
];

function pageIcon(page: Page, color: string) {
  const props = { color, size: 21, strokeWidth: 1.8 };
  if (page === "projects") return <FolderKanban {...props} />;
  if (page === "sessions") return <PanelsTopLeft {...props} />;
  return <UserRound {...props} />;
}

function parseHistory(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return [];
  const result: ChatMessage[] = [];
  for (const [index, raw] of value.entries()) {
    if (typeof raw !== "object" || raw === null) continue;
    const msg = raw as Record<string, unknown>;
    const key = `history-${String(msg.timestamp || "") || index}-${index}`;
    if (msg.role === "user") {
      const text = extractText(msg.content);
      if (text) result.push({ id: key, role: "user", text });
    }
    if (msg.role === "assistant" && Array.isArray(msg.content)) {
      let text = "";
      let reasoning = "";
      for (const part of msg.content) {
        if (typeof part !== "object" || part === null) continue;
        const p = part as Record<string, unknown>;
        if (p.type === "text") text += String(p.text || "");
        if (p.type === "thinking") reasoning += String(p.thinking || "");
      }
      if (text || reasoning)
        result.push({ id: key, role: "assistant", text, reasoning: reasoning || undefined });
    }
    if (msg.role === "toolResult" && Array.isArray(msg.content)) {
      const text = extractText(msg.content);
      if (text) result.push({ id: key, role: "tool", text });
    }
  }
  return result;
}

function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((part) =>
      typeof part === "object" && part !== null && typeof (part as Record<string, unknown>).text === "string"
        ? [(part as Record<string, unknown>).text as string]
        : [],
    )
    .join("");
}

function readStr(v: unknown): string {
  return typeof v === "string" ? v : String(v ?? "");
}

export default function App() {
  const [state, dispatch] = useReducer(appReducer, DEFAULT_RELAY_URL, createInitialState);
  const { auth, relay, hosts, nav, conn, session, chat, ui } = state;
  const { width } = useWindowDimensions();
  const wide = width >= 820;
  const listRef = useRef<FlatList<ChatMessage>>(null);
  const assistantKeyRef = useRef<string | null>(null);
  const tunnelRef = useRef<ReturnType<typeof useTunnel> | null>(null);

  const handleMessage = useCallback((hostId: string, msg: InboundMessage) => {
    const active = hostId === hosts.activeId;

    if (msg.type === "bridge.ready") {
      dispatch({ type: "HOST_CONNECTED", id: hostId });
      if (active) {
        dispatch({ type: "CONNECTED" });
        tunnelRef.current?.send(hostId, { type: "projects.list", id: createMessageId() });
      }
      return;
    }

    if (!active) return;

    if (msg.type === "bridge.process_exit") {
      dispatch({ type: "DISCONNECTED" });
      dispatch({ type: "FAIL", message: `Pi 已退出（code ${readStr(msg.exitCode)}），可在会话页恢复` });
      return;
    }

    if (
      msg.type === "bridge.error" ||
      (msg.type === "response" && msg.success === false)
    ) {
      dispatch({ type: "FAIL", message: `Pi：${readStr((msg as Record<string,unknown>).message || (msg as Record<string,unknown>).error || (msg as Record<string,unknown>).code)}` });
      return;
    }

    if (msg.type === "projects.list.result") {
      dispatch({ type: "PROJECTS_LOADED", projects: msg.projects, hostId });
      for (const project of msg.projects) {
        tunnelRef.current?.send(hostId, {
          type: "sessions.list",
          id: `sessions-${project.id}`,
          projectId: project.id,
        });
      }
      return;
    }

    if (msg.type === "sessions.list.result") {
      dispatch({ type: "SESSIONS_MERGE", sessions: msg.sessions });
      return;
    }

    if (msg.type === "session.created" || msg.type === "session.resumed") {
      dispatch({ type: "SESSION_CREATED_OR_RESUMED", session: msg.session });
      tunnelRef.current?.send(hostId, {
        type: "session.attach",
        id: createMessageId(),
        sessionId: msg.session.id,
      });
      return;
    }

    if (msg.type === "session.attached") {
      dispatch({ type: "SET_DIRECTORY", directory: msg.session.directory });
      dispatch({ type: "CHAT_CLEAR" });
      dispatch({ type: "OPEN_CHAT" });
      tunnelRef.current?.send(hostId, { type: "get_messages", id: "history" });
      return;
    }

    if (
      msg.type === "response" &&
      msg.command === "get_messages" &&
      msg.success &&
      msg.data
    ) {
      const messages = parseHistory(msg.data.messages);
      messages.forEach((m) => dispatch({ type: "CHAT_ADD_MESSAGE", message: m }));
      return;
    }

    if (msg.type === "agent_start") {
      assistantKeyRef.current = null;
      dispatch({ type: "CHAT_START_STREAMING" });
      return;
    }

    if (msg.type === "message_update") {
      const delta = msg.assistantMessageEvent;
      if (delta) {
        const key = assistantKeyRef.current || createMessageId();
        if (!assistantKeyRef.current) assistantKeyRef.current = key;
        if (delta.type === "text_delta") {
          dispatch({ type: "CHAT_APPEND", key, delta: readStr(delta.delta), thinking: false });
        }
        if (delta.type === "thinking_delta") {
          dispatch({ type: "CHAT_APPEND", key, delta: readStr(delta.delta), thinking: true });
        }
      }
      return;
    }

    if (msg.type === "agent_settled") {
      assistantKeyRef.current = null;
      dispatch({ type: "CHAT_STOP_STREAMING" });
    }
  }, [hosts.activeId]);

  const handleError = useCallback((hostId: string) => {
    if (hostId === hosts.activeId) {
      dispatch({ type: "FAIL", message: "WebSocket 连接错误" });
    }
  }, [hosts.activeId]);

  const handleClose = useCallback((hostId: string) => {
    dispatch({ type: "HOST_DISCONNECTED", id: hostId });
  }, []);

  const tunnel = useTunnel({
    onMessage: handleMessage,
    onError: handleError,
    onClose: handleClose,
  });
  tunnelRef.current = tunnel;

  const refreshHosts = useCallback(async (token: string) => {
    try {
      const result = await api<{ hosts: Host[] }>(relay.url, "/v1/hosts", {
        headers: { Authorization: `Bearer ${token}` },
      });
      dispatch({ type: "HOSTS_SET", hosts: result.hosts, setActive: true });
    } catch {
      // silently fail
    }
  }, [relay.url]);

  const restore = useCallback(async () => {
    try {
      const [savedUrl, known, enabled] = await Promise.all([
        loadEndpoint(),
        hasSavedSession(),
        loadBiometricLogin(),
      ]);
      const endpoint = savedUrl || DEFAULT_RELAY_URL;
      dispatch({ type: "SET_RELAY_URL", url: endpoint });
      dispatch({ type: "SET_BIOMETRIC", enabled });
      dispatch({ type: "AUTH_LOCKED", locked: known && enabled });

      const saved = await loadSession(enabled);
      if (!saved) return dispatch({ type: "AUTH_CONFIGURED" });

      const me = await api<{ user: ApiUser }>(endpoint, "/v1/auth/me", {
        headers: { Authorization: `Bearer ${saved}` },
      });
      const result = await api<{ hosts: Host[] }>(endpoint, "/v1/hosts", {
        headers: { Authorization: `Bearer ${saved}` },
      });

      dispatch({
        type: "AUTH_RESTORED",
        token: saved,
        user: { id: me.user.id, username: me.user.username, role: me.user.role },
        hosts: result.hosts,
      });
    } catch (error) {
      if (error instanceof Error && error.message === "valid session required") {
        await clearSession();
        dispatch({ type: "AUTH_LOCKED", locked: false });
      }
      dispatch({ type: "AUTH_CONFIGURED" });
    }
  }, []);

  useEffect(() => {
    restore();
    return () => tunnel.closeAll();
  }, []);

  const login = useCallback(async () => {
    try {
      await saveEndpoint(relay.url);
      const result = await api<{ token: string; user: ApiUser }>(relay.url, "/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: auth.username, password: auth.password }),
      });
      await saveSession(result.token, auth.biometric);
      dispatch({
        type: "AUTH_LOGIN",
        token: result.token,
        user: { id: result.user.id, username: result.user.username, role: result.user.role },
        hosts: [],
      });
      refreshHosts(result.token);
    } catch (error) {
      dispatch({ type: "FAIL", message: error instanceof Error ? error.message : "登录失败" });
    }
  }, [relay.url, auth.username, auth.password, auth.biometric, refreshHosts]);

  const connect = useCallback((hostId: string) => {
    const endpoint = relay.url.trim().replace(/\/$/, "");
    saveEndpoint(endpoint);
    dispatch({ type: "CLEAR_SESSION_DATA" });
    dispatch({ type: "HOST_SELECT", id: hostId, connected: false });
    dispatch({ type: "CONNECTING" });
    tunnel.connect(hostId, auth.token, endpoint, relayBases(endpoint).ws);
  }, [relay.url, auth.token, tunnel]);

  const disconnect = useCallback((hostId: string) => {
    tunnel.disconnect(hostId);
    dispatch({ type: "HOST_DISCONNECTED", id: hostId });
  }, [tunnel]);

  const sendMessage = useCallback(() => {
    const body = chat.input.trim();
    if (!conn.connected || chat.streaming || (!body && !chat.images.length)) return;
    const message = body || "请查看附件图片。";
    const id = createMessageId();
    dispatch({
      type: "CHAT_ADD_MESSAGE",
      message: { id, role: "user", text: message, images: chat.images.map((img) => img.uri) },
    });
    tunnel.send(hosts.activeId, {
      type: "prompt",
      id,
      message,
      images: chat.images.map(({ data, mimeType }) => ({ type: "image", data, mimeType })),
    });
    dispatch({ type: "CHAT_SET_INPUT", input: "" });
    dispatch({ type: "CHAT_SET_IMAGES", images: [] });
  }, [conn.connected, chat.streaming, chat.input, chat.images, hosts.activeId, tunnel]);

  const pickImages = useCallback(async () => {
    if (!conn.connected || chat.streaming) return;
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
      dispatch({ type: "SET_NOTICE", notice: "图片过大，请选择较小的图片" });
      return;
    }
    dispatch({ type: "CHAT_SET_IMAGES", images: next.slice(0, MAX_IMAGES) });
  }, [conn.connected, chat.streaming]);

  const toggleBiometric = useCallback(async () => {
    const next = !auth.biometric;
    try {
      await saveBiometricLogin(next);
      await saveSession(auth.token, next);
      dispatch({ type: "SET_BIOMETRIC", enabled: next });
    } catch {
      await saveBiometricLogin(auth.biometric);
      dispatch({ type: "FAIL", message: "无法更新指纹登录设置" });
    }
  }, [auth.biometric, auth.token]);

  const logout = useCallback(async () => {
    tunnel.closeAll();
    await clearSession();
    dispatch({ type: "AUTH_LOGOUT" });
  }, [tunnel]);

  const pairDevice = useCallback(async () => {
    try {
      await api(relay.url, "/v1/pairings/confirm", {
        method: "POST",
        headers: { Authorization: `Bearer ${auth.token}` },
        body: JSON.stringify({ userCode: relay.pairingCode, confirm: true }),
      });
      dispatch({ type: "SET_PAIRING_CODE", code: "" });
      await refreshHosts(auth.token);
    } catch {
      // silently fail
    }
  }, [relay.url, relay.pairingCode, auth.token, refreshHosts]);

  const openSession = useCallback(
    (session: Session) => {
      if (!conn.connected) return;
      tunnel.send(hosts.activeId, {
        type: session.running ? "session.attach" : "session.resume",
        id: createMessageId(),
        sessionId: session.id,
      });
    },
    [conn.connected, hosts.activeId, tunnel],
  );

  const createSession = useCallback(
    (projectId: string) => {
      if (!conn.connected) return;
      tunnel.send(hosts.activeId, {
        type: "session.create",
        id: createMessageId(),
        projectId,
      });
    },
    [conn.connected, hosts.activeId, tunnel],
  );

  const addProject = useCallback(() => {
    if (session.projectDirectory.trim()) {
      tunnel.send(hosts.activeId, {
        type: "project.add",
        id: createMessageId(),
        name: session.projectName.trim(),
        directory: session.projectDirectory.trim(),
      });
    }
  }, [session.projectDirectory, session.projectName, hosts.activeId, tunnel]);

  const handleHostSelect = useCallback(
    (id: string) => {
      if (id === hosts.activeId) return;
      const alive = hosts.connectedIds.includes(id);
      dispatch({ type: "HOST_SELECT", id, connected: alive });
      if (alive) {
        tunnel.send(id, { type: "projects.list", id: createMessageId() });
      }
    },
    [hosts.activeId, hosts.connectedIds, tunnel],
  );

  const handleConnect = useCallback(() => connect(hosts.activeId), [connect, hosts.activeId]);
  const handleDisconnect = useCallback(() => disconnect(hosts.activeId), [disconnect, hosts.activeId]);

  if (!auth.configured) {
    return (
      <SafeAreaView className="flex-1 justify-center items-center bg-background">
        <ActivityIndicator />
      </SafeAreaView>
    );
  }

  if (!auth.user) {
    return (
      <Login
        locked={auth.locked}
        relayUrl={relay.url}
        username={auth.username}
        password={auth.password}
        notice={conn.notice}
        onRelayChange={(v) => dispatch({ type: "SET_RELAY_URL", url: v })}
        onUsernameChange={(v) => dispatch({ type: "AUTH_SET_FIELD", field: "username", value: v })}
        onPasswordChange={(v) => dispatch({ type: "AUTH_SET_FIELD", field: "password", value: v })}
        onLogin={login}
        onUnlock={restore}
      />
    );
  }

  const subtitle =
    nav.page === "projects"
      ? "项目与下级会话"
      : nav.page === "sessions"
        ? "最近与全部会话"
        : "账号、设备与偏好";

  const navigation = (
    <View
      className={
        wide
          ? "w-[150px] border-r border-[0.5px] border-border p-3 gap-2"
          : "min-h-[58px] flex-row border-t border-[0.5px] border-border"
      }
    >
      {wide && <Text className="text-text text-xl font-extrabold mb-4.5">Lay</Text>}
      {pages.map((item) => (
        <Pressable
          key={item.page}
          className="flex-1 min-h-[46px] items-center justify-center gap-1"
          onPress={() => dispatch({ type: "SET_PAGE", page: item.page })}
          accessibilityLabel={item.label}
        >
          {pageIcon(
            item.page,
            nav.page === item.page ? "#5630dc" : "#736f8a",
          )}
          {wide && (
            <Text
              className={`text-xs font-semibold ${
                nav.page === item.page ? "text-accent" : "text-muted"
              }`}
            >
              {item.label}
            </Text>
          )}
        </Pressable>
      ))}
    </View>
  );

  if (nav.chatOpen) {
    return (
      <SafeAreaView className="flex-1 bg-background">
        <StatusBar style={ui.theme === "dark" ? "light" : "dark"} />
        <Chat
          connected={conn.connected}
          streaming={chat.streaming}
          directory={session.directory}
          notice={conn.notice}
          messages={chat.messages}
          input={chat.input}
          images={chat.images}
          listRef={listRef}
          onBack={() => dispatch({ type: "CLOSE_CHAT" })}
          onInputChange={(v) => dispatch({ type: "CHAT_SET_INPUT", input: v })}
          onPickImage={pickImages}
          onRemoveImage={(uri) =>
            dispatch({
              type: "CHAT_SET_IMAGES",
              images: chat.images.filter((img) => img.uri !== uri),
            })
          }
          onSend={sendMessage}
          onStop={() =>
            tunnel.send(hosts.activeId, { type: "abort", id: createMessageId() })
          }
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background">
      <StatusBar style={ui.theme === "dark" ? "light" : "dark"} />
      <View className={`flex-1 ${wide ? "flex-row" : "flex-col"}`}>
        {wide && navigation}
        <View className="flex-1">
          <Header title={nav.page === "projects" ? "项目" : nav.page === "sessions" ? "会话" : "我的"} subtitle={subtitle} />
          {nav.page === "projects" && (
            <Projects
              connected={conn.connected}
              projects={session.projects}
              sessions={session.sessions}
              name={session.projectName}
              directory={session.projectDirectory}
              expanded={session.expandedProject}
              onNameChange={(v) => dispatch({ type: "SET_PROJECT_NAME", name: v })}
              onDirectoryChange={(v) => dispatch({ type: "SET_PROJECT_DIRECTORY", directory: v })}
              onExpand={(id) => dispatch({ type: "SET_EXPANDED_PROJECT", id })}
              onAdd={addProject}
              onCreate={createSession}
              onOpen={openSession}
            />
          )}
          {nav.page === "sessions" && (
            <Sessions
              connected={conn.connected}
              hosts={hosts.list}
              projects={session.projects}
              sessions={session.sessions}
              selectedHost={hosts.activeId}
              loadedHost={session.loadedHost}
              deviceFilter={session.deviceFilter}
              projectFilter={session.projectFilter}
              onDeviceFilter={(v) => dispatch({ type: "SET_DEVICE_FILTER", id: v })}
              onProjectFilter={(v) => dispatch({ type: "SET_PROJECT_FILTER", id: v })}
              onOpen={openSession}
            />
          )}
          {nav.page === "me" && (
            <Me
              user={auth.user!}
              hosts={hosts.list}
              hostId={hosts.activeId}
              connected={conn.connected}
              status={conn.status}
              relayUrl={relay.url}
              pairingCode={relay.pairingCode}
              biometric={auth.biometric}
              dark={ui.theme === "dark"}
              onHostSelect={handleHostSelect}
              onPairingChange={(v) => dispatch({ type: "SET_PAIRING_CODE", code: v })}
              onPair={pairDevice}
              onConnect={handleConnect}
              onDisconnect={handleDisconnect}
              onRelayChange={(v) => dispatch({ type: "SET_RELAY_URL", url: v })}
              onThemeToggle={() => dispatch({ type: "TOGGLE_THEME" })}
              onBiometricToggle={toggleBiometric}
              onLogout={logout}
            />
          )}
        </View>
        {!wide && navigation}
      </View>
    </SafeAreaView>
  );
}
