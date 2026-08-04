import * as ImagePicker from "expo-image-picker";
import { StatusBar } from "expo-status-bar";
import { FolderKanban, PanelsTopLeft, UserRound } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Chat } from "./src/components/Chat";
import { Header } from "./src/components/Header";
import { Login } from "./src/components/Login";
import { Me } from "./src/components/Me";
import { Projects } from "./src/components/Projects";
import { Sessions } from "./src/components/Sessions";
import { dispatchInbound } from "./src/domain/dispatcher";
import { createMessageId } from "./src/domain/id";
import type { InboundMessage } from "./src/domain/protocol";
import type { ChatMessage, Host, Page, PromptImage, Project, Session } from "./src/domain/types";
import { appReducer, createInitialState } from "./src/hooks/useAppState";
import { useTunnel } from "./src/hooks/useTunnel";
import { api, relayBases, type User as ApiUser } from "./src/api";
import { ColorContext, palettes } from "./src/theme";
import {
  clearSession, hasSavedSession, loadBiometricLogin, loadEndpoint,
  loadSession, saveBiometricLogin, saveEndpoint, saveSession,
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
  const p = { color, size: 21, strokeWidth: 1.8 };
  if (page === "projects") return <FolderKanban {...p} />;
  if (page === "sessions") return <PanelsTopLeft {...p} />;
  return <UserRound {...p} />;
}

export default function App() {
  const [state, dispatch] = useReducer(appReducer, DEFAULT_RELAY_URL, createInitialState);
  const { auth, relay, hosts, nav, conn, session, chat, ui } = state;
  const { width } = useWindowDimensions();
  const wide = width >= 820;
  const listRef = useRef<FlatList<ChatMessage>>(null);
  const tunnelRef = useRef<ReturnType<typeof useTunnel> | null>(null);
  const activeHostRef = useRef("");
  const directoryRef = useRef('');

  const handleMessage = useCallback((hostId: string, msg: InboundMessage) => {
    const result = dispatchInbound(msg, hostId);
    for (const action of result.actions) dispatch(action);
    for (const cmd of result.tunnelCmds) {
      if (cmd.type === "send") tunnelRef.current?.send(cmd.hostId, cmd.msg);
    }
  }, []);

  const tunnel = useTunnel({
    onMessage: handleMessage,
    onError: () => {},
    onClose: (hostId) => dispatch({ type: "HOST_DISCONNECTED", id: hostId }),
  });
  tunnelRef.current = tunnel;

  const connectAllHosts = useCallback((hostList: Host[], token: string, endpoint: string) => {
    const wsBase = relayBases(endpoint.trim().replace(/\/$/, "")).ws;
    for (const host of hostList) {
      if (host.online) tunnel.connect(host.id, token, endpoint, wsBase);
    }
  }, [tunnel]);

  const refreshHosts = useCallback(async (token: string) => {
    try {
      const result = await api<{ hosts: Host[] }>(relay.url, "/v1/hosts", { headers: { Authorization: `Bearer ${token}` } });
      dispatch({ type: "HOSTS_SET", hosts: result.hosts });
      connectAllHosts(result.hosts, token, relay.url);
    } catch { /* non-critical */ }
  }, [relay.url, connectAllHosts]);

  const restore = useCallback(async () => {
    try {
      const [savedUrl, known, enabled] = await Promise.all([loadEndpoint(), hasSavedSession(), loadBiometricLogin()]);
      const endpoint = savedUrl || DEFAULT_RELAY_URL;
      dispatch({ type: "SET_RELAY_URL", url: endpoint });
      dispatch({ type: "SET_BIOMETRIC", enabled });
      dispatch({ type: "AUTH_LOCKED", locked: known && enabled });
      const saved = await loadSession(enabled);
      if (!saved) return dispatch({ type: "AUTH_CONFIGURED" });
      const [me, result] = await Promise.all([
        api<{ user: ApiUser }>(endpoint, "/v1/auth/me", { headers: { Authorization: `Bearer ${saved}` } }),
        api<{ hosts: Host[] }>(endpoint, "/v1/hosts", { headers: { Authorization: `Bearer ${saved}` } }),
      ]);
      dispatch({ type: "AUTH_AUTHENTICATED", token: saved, user: { id: me.user.id, username: me.user.username, role: me.user.role }, hosts: result.hosts });
      connectAllHosts(result.hosts, saved, endpoint);
    } catch (error) {
      if (error instanceof Error && error.message === "valid session required") { await clearSession(); dispatch({ type: "AUTH_LOCKED", locked: false }); }
      dispatch({ type: "AUTH_CONFIGURED" });
    }
  }, [connectAllHosts]);

  useEffect(() => { restore(); return () => tunnel.closeAll(); }, []);

  const login = useCallback(async () => {
    try {
      await saveEndpoint(relay.url);
      const result = await api<{ token: string; user: ApiUser }>(relay.url, "/v1/auth/login", {
        method: "POST", body: JSON.stringify({ username: auth.username, password: auth.password }),
      });
      await saveSession(result.token, auth.biometric);
      dispatch({ type: "AUTH_AUTHENTICATED", token: result.token, user: { id: result.user.id, username: result.user.username, role: result.user.role }, hosts: [] });
      refreshHosts(result.token);
    } catch (error) {
      dispatch({ type: "FAIL", message: error instanceof Error ? error.message : "登录失败" });
    }
  }, [relay.url, auth.username, auth.password, auth.biometric, refreshHosts]);

  const sendMessage = useCallback(() => {
    const body = chat.input.trim();
    const hostId = activeHostRef.current;
    if (chat.streaming || (!body && !chat.images.length) || !hostId) return;
    const message = body || "请查看附件图片。";
    const id = createMessageId();
    dispatch({ type: "CHAT_ADD_MESSAGE", message: { id, role: "user", text: message, images: chat.images.map((img) => img.uri) } });
    tunnel.send(hostId, { type: "prompt", id, message, images: chat.images.map(({ data, mimeType }) => ({ type: "image", data, mimeType })) });
    dispatch({ type: "CHAT_SET_INPUT", input: "" });
    dispatch({ type: "CHAT_SET_IMAGES", images: [] });
  }, [chat, tunnel]);

  const pickImages = useCallback(async () => {
    if (chat.streaming) return;
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsMultipleSelection: true, selectionLimit: MAX_IMAGES, base64: true, quality: 0.55 });
    if (result.canceled) return;
    const next: PromptImage[] = result.assets.flatMap((asset) => asset.base64 && asset.base64.length <= MAX_IMAGE_DATA ? [{ uri: asset.uri, data: asset.base64, mimeType: asset.mimeType || "image/jpeg" }] : []);
    if (!next.length) { dispatch({ type: "SET_NOTICE", notice: "图片过大，请选择较小的图片" }); return; }
    dispatch({ type: "CHAT_SET_IMAGES", images: next.slice(0, MAX_IMAGES) });
  }, [chat.streaming]);

  const toggleBiometric = useCallback(async () => {
    const next = !auth.biometric;
    try { await saveBiometricLogin(next); await saveSession(auth.token, next); dispatch({ type: "SET_BIOMETRIC", enabled: next }); }
    catch { await saveBiometricLogin(auth.biometric); dispatch({ type: "FAIL", message: "无法更新指纹登录设置" }); }
  }, [auth.biometric, auth.token]);

  const logout = useCallback(async () => { tunnel.closeAll(); await clearSession(); dispatch({ type: "AUTH_LOGOUT" }); }, [tunnel]);

  const pairDevice = useCallback(async () => {
    try {
      await api(relay.url, "/v1/pairings/confirm", { method: "POST", headers: { Authorization: `Bearer ${auth.token}` }, body: JSON.stringify({ userCode: relay.pairingCode, confirm: true }) });
      dispatch({ type: "SET_PAIRING_CODE", code: "" });
      await refreshHosts(auth.token);
    } catch { /* non-critical */ }
  }, [relay.url, relay.pairingCode, auth.token, refreshHosts]);

  const openSession = useCallback((s: Session, hostId: string) => {
    activeHostRef.current = hostId;
    directoryRef.current = s.directory;
    tunnel.send(hostId, { type: s.running ? "session.attach" : "session.resume", id: createMessageId(), sessionId: s.id });
  }, [tunnel]);

  const createSession = useCallback((projectId: string, hostId: string) => {
    activeHostRef.current = hostId;
    tunnel.send(hostId, { type: "session.create", id: createMessageId(), projectId });
  }, [tunnel]);

  const addProject = useCallback((hostId: string) => {
    if (!session.projectDirectory.trim()) return;
    tunnel.send(hostId, { type: "project.add", id: createMessageId(), name: session.projectName.trim(), directory: session.projectDirectory.trim() });
  }, [session.projectDirectory, session.projectName, tunnel]);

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

  const colors = palettes[ui.theme];
  const anyConnected = hosts.connectedIds.length > 0;

  // --- render ---

  if (!auth.configured) {
    return (
      <ColorContext.Provider value={colors}>
        <SafeAreaView style={[styles.center, { backgroundColor: colors.background }]}>
          <ActivityIndicator />
        </SafeAreaView>
      </ColorContext.Provider>
    );
  }

  if (!auth.user) {
    return (
      <ColorContext.Provider value={colors}>
        <Login
          locked={auth.locked} relayUrl={relay.url} username={auth.username} password={auth.password} notice={conn.notice}
          onRelayChange={(v) => dispatch({ type: "SET_RELAY_URL", url: v })}
          onUsernameChange={(v) => dispatch({ type: "AUTH_SET_FIELD", field: "username", value: v })}
          onPasswordChange={(v) => dispatch({ type: "AUTH_SET_FIELD", field: "password", value: v })}
          onLogin={login} onUnlock={restore}
        />
      </ColorContext.Provider>
    );
  }

  const subtitle = nav.page === "projects" ? "项目与下级会话" : nav.page === "sessions" ? "最近与全部会话" : "账号、设备与偏好";

  const navigation = (
    <View style={[wide ? styles.sideNav : styles.bottomNav, { borderColor: colors.border, backgroundColor: colors.surface }]}>
      {wide && <Text style={[styles.brand, { color: colors.text }]}>Lay</Text>}
      {pages.map((item) => (
        <Pressable key={item.page} style={styles.navItem} onPress={() => dispatch({ type: "SET_PAGE", page: item.page })} accessibilityLabel={item.label}>
          {pageIcon(item.page, nav.page === item.page ? colors.accent : colors.muted)}
          {wide && <Text style={[styles.navText, { color: nav.page === item.page ? colors.accent : colors.muted }]}>{item.label}</Text>}
        </Pressable>
      ))}
    </View>
  );

  return (
    <ColorContext.Provider value={colors}>
      {nav.chatOpen ? (
        <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
          <StatusBar style={ui.theme === "dark" ? "light" : "dark"} />
          <Chat
            connected={true}
            streaming={chat.streaming}
            directory={directoryRef.current}
            notice={conn.notice}
            messages={chat.messages} input={chat.input} images={chat.images} listRef={listRef}
            onBack={() => dispatch({ type: "CLOSE_CHAT" })}
            onInputChange={(v) => dispatch({ type: "CHAT_SET_INPUT", input: v })}
            onPickImage={pickImages}
            onRemoveImage={(uri) => dispatch({ type: "CHAT_SET_IMAGES", images: chat.images.filter((img) => img.uri !== uri) })}
            onSend={sendMessage}
            onStop={() => tunnel.send(activeHostRef.current, { type: "abort", id: createMessageId() })}
          />
        </SafeAreaView>
      ) : (
        <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
          <StatusBar style={ui.theme === "dark" ? "light" : "dark"} />
          <View style={[styles.shell, !wide && styles.mobileShell]}>
            {wide && navigation}
            <View style={styles.content}>
              <Header title={nav.page === "projects" ? "项目" : nav.page === "sessions" ? "会话" : "我的"} subtitle={subtitle} />
              {nav.page === "projects" && (
                <Projects
                  connected={anyConnected}
                  projects={allProjects}
                  sessions={allSessions}
                  name={session.projectName} directory={session.projectDirectory} expanded={session.expandedProject}
                  onNameChange={(v) => dispatch({ type: "SET_PROJECT_NAME", name: v })}
                  onDirectoryChange={(v) => dispatch({ type: "SET_PROJECT_DIRECTORY", directory: v })}
                  onExpand={(id) => dispatch({ type: "SET_EXPANDED_PROJECT", id })}
                  onAdd={() => {
                    // add to the first connected host
                    const first = hosts.connectedIds[0];
                    if (first) addProject(first);
                  }}
                  onCreate={(projectId) => {
                    const proj = allProjects.find((p) => p.id === projectId);
                    if (proj) createSession(projectId, proj.hostId);
                  }}
                  onOpen={(s) => openSession(s, (s as Session & { hostId: string }).hostId)}
                />
              )}
              {nav.page === "sessions" && (
                <Sessions
                  connected={anyConnected}
                  hosts={hosts.list}
                  projects={allProjects}
                  sessions={allSessions}
                  projectFilter={session.projectFilter}
                  connectedIds={hosts.connectedIds}
                  onProjectFilter={(v) => dispatch({ type: "SET_PROJECT_FILTER", id: v })}
                  onOpen={(s) => openSession(s as Session & { hostId: string }, (s as Session & { hostId: string }).hostId)}
                />
              )}
              {nav.page === "me" && (
                <Me
                  user={auth.user!} hosts={hosts.list} connectedIds={hosts.connectedIds}
                  status={conn.status} relayUrl={relay.url} pairingCode={relay.pairingCode}
                  biometric={auth.biometric} dark={ui.theme === "dark"}
                  onPairingChange={(v) => dispatch({ type: "SET_PAIRING_CODE", code: v })}
                  onPair={pairDevice}
                  onRelayChange={(v) => dispatch({ type: "SET_RELAY_URL", url: v })}
                  onThemeToggle={() => dispatch({ type: "TOGGLE_THEME" })}
                  onBiometricToggle={toggleBiometric} onLogout={logout}
                />
              )}
            </View>
            {!wide && navigation}
          </View>
        </SafeAreaView>
      )}
    </ColorContext.Provider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  shell: { flex: 1, flexDirection: "row" },
  mobileShell: { flexDirection: "column" },
  content: { flex: 1 },
  center: { flex: 1, justifyContent: "center", alignItems: "center" },
  sideNav: { width: 150, borderRightWidth: StyleSheet.hairlineWidth, padding: 12, gap: 8 },
  bottomNav: { minHeight: 58, flexDirection: "row", borderTopWidth: StyleSheet.hairlineWidth },
  brand: { fontSize: 21, fontWeight: "800", marginBottom: 18 },
  navItem: { flex: 1, minHeight: 46, alignItems: "center", justifyContent: "center", gap: 4 },
  navText: { fontSize: 12, fontWeight: "600" },
});
