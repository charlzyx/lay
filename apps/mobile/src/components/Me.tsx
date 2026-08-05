import { LinearGradient } from "expo-linear-gradient";
import { Laptop, Moon, Sun } from "lucide-react-native";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { Host, User } from "../domain/types";
import { useColors } from "../theme";
import { Empty } from "./Empty";
import { Setting } from "./Setting";

export function Me({
  user,
  hosts,
  connectedIds,
  relayUrl,
  pairingCode,
  biometric,
  dark,
  appVersion,
  appBuild,
  availableUpdate,
  checkingUpdate,
  onCheckUpdate,
  onInstallUpdate,
  onPairingChange,
  onPair,
  onRelayChange,
  onThemeToggle,
  onBiometricToggle,
  onLogout,
}: {
  user: User;
  hosts: Host[];
  connectedIds: string[];
  relayUrl: string;
  dark: boolean;
  pairingCode: string;
  biometric: boolean;
  appVersion: string;
  appBuild: string;
  availableUpdate: string | null;
  checkingUpdate: boolean;
  onCheckUpdate: () => void;
  onInstallUpdate: () => void;
  onPairingChange: (v: string) => void;
  onPair: () => void;
  onRelayChange: (v: string) => void;
  onThemeToggle: () => void;
  onBiometricToggle: () => void;
  onLogout: () => void;
}) {
  const c = useColors();
  const onlineCount = hosts.filter((h) => h.online).length;

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <LinearGradient
        colors={["#271c90", "#7146e8", "#a06bf2"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.hero}
      >
        <Text style={styles.heroEyebrow}>LAY WORKSPACE</Text>
        <Text style={styles.heroTitle}>{user.username}</Text>
        <Pressable onPress={onLogout} hitSlop={8}>
          <Text style={styles.heroAction}>退出登录</Text>
        </Pressable>
      </LinearGradient>

      <View style={styles.sectionHeader}>
        <Text style={[styles.rowTitle, { color: c.text }]}>我的设备</Text>
        <Text style={[styles.meta, { color: c.muted }]}>{onlineCount} 台在线</Text>
      </View>

      {hosts.length === 0 ? (
        <Empty text="输入机器码绑定一台 Host。" />
      ) : (
        hosts.map((host) => {
          const connected = connectedIds.includes(host.id);
          return (
            <View
              key={host.id}
              style={[styles.hostCard, { borderColor: c.border, backgroundColor: c.surface }]}
            >
              <View style={styles.hostRow}>
                <View style={styles.inline}>
                  <View style={[styles.hostIcon, { backgroundColor: c.background }]}>
                    <Laptop color={c.accent} size={19} />
                  </View>
                  <View>
                    <Text style={[styles.rowTitle, { color: c.text }]}>
                      {host.displayName || host.hostname}
                    </Text>
                    <Text style={[styles.meta, { color: c.muted }]}>
                      {host.os} · {host.arch}
                    </Text>
                  </View>
                </View>
                <View style={styles.statusRow}>
                  <View
                    style={[
                      styles.dot,
                      {
                        backgroundColor: connected ? c.success : host.online ? c.warning : c.muted,
                      },
                    ]}
                  />
                  <Text
                    style={[
                      styles.statusBadge,
                      { color: connected ? c.success : host.online ? c.warning : c.muted },
                    ]}
                  >
                    {connected ? "已连接" : host.online ? "在线" : "离线"}
                  </Text>
                </View>
              </View>
            </View>
          );
        })
      )}

      <Text style={[styles.sectionLabel, { color: c.muted }]}>绑定新设备</Text>
      <View style={styles.inline}>
        <TextInput
          style={[styles.field, styles.flex, { color: c.text, borderColor: c.border }]}
          value={pairingCode}
          onChangeText={onPairingChange}
          placeholder="机器码"
          placeholderTextColor={c.muted}
        />
        <Pressable style={[styles.smallBtn, { backgroundColor: c.accent }]} onPress={onPair}>
          <Text style={styles.btnText}>绑定</Text>
        </Pressable>
      </View>

      <Text style={[styles.sectionLabel, { color: c.muted }]}>偏好</Text>
      <View style={[styles.prefsCard, { backgroundColor: c.surface }]}>
        <Setting
          title="深色模式"
          description="默认亮色；需要时再开启。"
          value={dark}
          onChange={onThemeToggle}
          icon={dark ? <Moon color={c.accent} size={19} /> : <Sun color={c.accent} size={19} />}
        />
        <Setting
          title="指纹登录"
          description="启动 Lay 时使用系统指纹或设备凭据登录。"
          value={biometric}
          onChange={onBiometricToggle}
        />
      </View>

      <Text style={[styles.sectionLabel, { color: c.muted }]}>Relay</Text>
      <TextInput
        style={[styles.field, { color: c.text, borderColor: c.border }]}
        value={relayUrl}
        onChangeText={onRelayChange}
        placeholder="Relay 地址"
        placeholderTextColor={c.muted}
        autoCapitalize="none"
      />

      <View style={styles.appFooter}>
        <Text style={[styles.appVersion, { color: c.muted }]}>
          Lay v{appVersion} · build {appBuild}
        </Text>
        <Pressable
          onPress={availableUpdate ? onInstallUpdate : onCheckUpdate}
          disabled={checkingUpdate}
          accessibilityLabel={availableUpdate ? `下载 Lay ${availableUpdate}` : "检查 Lay 更新"}
        >
          <Text style={[styles.updateAction, { color: c.accent }]}>
            {checkingUpdate
              ? "检查中…"
              : availableUpdate
                ? `更新到 v${availableUpdate}`
                : "检查更新"}
          </Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 20, gap: 12 },
  hero: { padding: 20, borderRadius: 16, gap: 8 },
  heroEyebrow: {
    color: "rgba(255,255,255,0.78)",
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  heroTitle: { color: "#fff", fontSize: 27, fontWeight: "800" },
  heroAction: { color: "#fff", fontSize: 14, fontWeight: "700" },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 10,
  },
  hostCard: { borderRadius: 14, padding: 15, gap: 6, borderWidth: StyleSheet.hairlineWidth },
  hostRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  inline: { flexDirection: "row", alignItems: "center", gap: 10 },
  hostIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  rowTitle: { fontSize: 16, fontWeight: "700" },
  meta: { fontSize: 13, lineHeight: 19 },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  statusBadge: { fontSize: 13, fontWeight: "700" },
  sectionLabel: {
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.4,
    marginTop: 12,
    textTransform: "uppercase",
  },
  field: {
    minHeight: 46,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 14,
  },
  flex: { flex: 1 },
  smallBtn: {
    minHeight: 42,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  btnText: { color: "#fff", fontWeight: "700" },
  prefsCard: { borderRadius: 14, paddingHorizontal: 14 },
  appFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
  },
  appVersion: { fontSize: 12 },
  updateAction: { fontSize: 12, fontWeight: "700" },
});
