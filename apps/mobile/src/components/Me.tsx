import { LinearGradient } from "expo-linear-gradient";
import { Fingerprint, Link, Moon, Pencil, Sun } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import Animated from "react-native-reanimated";
import type { Host, User } from "../domain/types";
import { radii, useColors } from "../theme";
import { BottomSheet } from "./BottomSheet";
import { PageHeader } from "./PageHeader";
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
  onRenameHost,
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
  onRenameHost: (host: Host, displayName: string) => void;
}) {
  const [renameTarget, setRenameTarget] = useState<Host | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const c = useColors();
  const onlineCount = hosts.filter((h) => h.online).length;
  return (
    <Animated.ScrollView contentContainerStyle={styles.scroll} stickyHeaderIndices={[0]}>
      <PageHeader title="我的" subtitle="账号、设备与偏好" value={onlineCount} label="台在线" />
      <View style={styles.page}>
        <LinearGradient
          colors={["#271c90", "#7146e8", "#a06bf2"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.hero}
        >
          <View style={styles.heroRow}>
            <View style={styles.heroCopy}>
              <Text style={styles.heroEyebrow}>LAY WORKSPACE</Text>
              <Text style={styles.heroTitle}>{user.username}</Text>
            </View>
            <Pressable onPress={onLogout} hitSlop={8} accessibilityLabel="退出登录">
              <Text style={styles.heroAction}>退出登录</Text>
            </Pressable>
          </View>
        </LinearGradient>
        <View style={[styles.deviceCard, { backgroundColor: c.surface }]}>
          {hosts.map((host) => {
            const connected = connectedIds.includes(host.id);
            return (
              <View key={host.id} style={styles.deviceRow}>
                <View style={styles.hostCopy}>
                  <Text style={[styles.rowTitle, { color: c.text }]}>
                    {host.displayName || host.hostname}
                  </Text>
                  <Text style={[styles.meta, { color: c.muted }]}>
                    {host.os} · {host.arch}
                  </Text>
                </View>
                <View style={styles.hostActions}>
                  <Pressable
                    onPress={() => {
                      setRenameTarget(host);
                      setRenameValue(host.displayName || host.hostname);
                    }}
                    hitSlop={8}
                    accessibilityLabel="重命名设备"
                  >
                    <Pencil color={c.muted} size={17} />
                  </Pressable>
                  <View style={styles.statusRow}>
                    <View
                      style={[
                        styles.dot,
                        {
                          backgroundColor: connected
                            ? c.success
                            : host.online
                              ? c.warning
                              : c.muted,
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
                <View style={[styles.rowDivider, { backgroundColor: c.border }]} />
              </View>
            );
          })}
          <View style={styles.deviceRow}>
            <TextInput
              style={[styles.field, styles.bindInput, { color: c.text, borderColor: c.border }]}
              value={pairingCode}
              onChangeText={onPairingChange}
              placeholder="绑定新设备"
              placeholderTextColor={c.muted}
              autoCapitalize="none"
            />
            <Pressable
              onPress={onPair}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="确认绑定"
            >
              <Link color={c.accent} size={19} />
            </Pressable>
          </View>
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
            icon={<Fingerprint color={biometric ? c.accent : c.muted} size={19} />}
            last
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
      </View>
      <BottomSheet
        visible={Boolean(renameTarget)}
        title="重命名设备"
        onClose={() => setRenameTarget(null)}
      >
        <View style={styles.sheetContent}>
          <TextInput
            autoFocus
            style={[styles.field, { color: c.text, borderColor: c.border }]}
            value={renameValue}
            onChangeText={setRenameValue}
            placeholder="设备名称"
            placeholderTextColor={c.muted}
            maxLength={128}
          />
          <Pressable
            style={[
              styles.renameButton,
              { backgroundColor: renameValue.trim() ? c.accent : c.muted },
            ]}
            disabled={!renameValue.trim()}
            onPress={() => {
              if (!renameTarget || !renameValue.trim()) return;
              onRenameHost(renameTarget, renameValue.trim());
              setRenameTarget(null);
            }}
          >
            <Text style={styles.btnText}>保存名称</Text>
          </Pressable>
        </View>
      </BottomSheet>
    </Animated.ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingBottom: 16 },
  page: { paddingHorizontal: 20, paddingTop: 12, gap: 12 },
  hero: { padding: 20, borderRadius: 16, gap: 8 },
  heroRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 12,
  },
  heroCopy: { flex: 1, gap: 6 },
  heroEyebrow: {
    color: "rgba(255,255,255,0.78)",
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  heroTitle: { color: "#fff", fontSize: 27, fontWeight: "800" },
  heroAction: { color: "#fff", fontSize: 14, fontWeight: "700" },
  deviceCard: { borderRadius: 14, overflow: "hidden" },
  deviceRow: {
    minHeight: 64,
    paddingHorizontal: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  rowDivider: {
    position: "absolute",
    left: 15,
    right: 0,
    bottom: 0,
    height: StyleSheet.hairlineWidth,
  },
  rowTitle: { fontSize: 16, fontWeight: "700" },
  meta: { fontSize: 13, lineHeight: 19 },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  statusBadge: { fontSize: 13, fontWeight: "700", lineHeight: 16, includeFontPadding: false },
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
    borderRadius: radii.input,
    paddingHorizontal: 14,
    fontSize: 14,
  },
  hostCopy: { flex: 1 },
  hostActions: { alignItems: "flex-end", gap: 8 },
  sheetContent: { gap: 12, paddingBottom: 8, paddingHorizontal: 20 },
  renameButton: {
    minHeight: 44,
    borderRadius: radii.button,
    alignItems: "center",
    justifyContent: "center",
  },
  bindInput: { flex: 1, minWidth: 0 },
  btnText: { color: "#fff", fontWeight: "700" },
  prefsCard: { borderRadius: 14, overflow: "hidden" },
  appFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
  },
  appVersion: { fontSize: 12 },
  updateAction: { fontSize: 12, fontWeight: "700" },
});
