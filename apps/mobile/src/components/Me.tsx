import { LinearGradient } from "expo-linear-gradient";
import { Check, ChevronRight, Fingerprint, Link, Moon, Palette, Pencil, Plus, Sun, Trash2 } from "lucide-react-native";
import { useRef, useState } from "react";
import { Alert, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import Animated from "react-native-reanimated";
import type { Host, User } from "../domain/types";
import { accentThemes, radii, shade, useColors } from "../theme";
import { BottomSheet } from "./BottomSheet";
import { Empty } from "./Empty";
import { PageHeader } from "./PageHeader";
import { Setting } from "./Setting";
import { ActionButtons } from "./ActionButtons";
import { ColorPickerPanel } from "./ui/color-picker";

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
  themeColor,
  themeCustomColor,
  onThemeColorChange,
  onBiometricToggle,
  onLogout,
  onRenameHost,
  onRemoveHost,
  refreshing,
  onRefresh,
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
  themeColor: string;
  themeCustomColor: string;
  onThemeColorChange: (key: string, customHex?: string) => void;
  onBiometricToggle: () => void;
  onLogout: () => void;
  onRenameHost: (host: Host, displayName: string) => void;
  onRemoveHost: (host: Host) => void;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  const [renameTarget, setRenameTarget] = useState<Host | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [bindDrawerOpen, setBindDrawerOpen] = useState(false);
  const [colorDrawerOpen, setColorDrawerOpen] = useState(false);
  const [pickedColor, setPickedColor] = useState("#5630dc");
  const colorSnapshotRef = useRef("#5630dc");
  const c = useColors();
  const onlineCount = hosts.filter((h) => h.online).length;
  return (
    <Animated.ScrollView
      contentContainerStyle={styles.scroll}
      stickyHeaderIndices={[0]}
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={Boolean(refreshing)}
            onRefresh={onRefresh}
            tintColor={c.accent}
            colors={[c.accent]}
          />
        ) : undefined
      }
    >
      <PageHeader title="我的" subtitle="账号、设备与偏好" value={onlineCount} label="台在线" />
      <View style={styles.page}>
        <LinearGradient
          colors={[shade(c.accent, -0.45), c.accent, shade(c.accent, 0.28)]}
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
        <View style={styles.deviceSectionHeader}>
          <Text style={[styles.sectionLabel, { color: c.muted }]}>设备 · {hosts.length}</Text>
          <Pressable
            style={styles.bindEntry}
            onPress={() => setBindDrawerOpen(true)}
            accessibilityLabel="绑定新设备"
          >
            <Plus color={c.accent} size={15} />
            <Text style={[styles.bindEntryText, { color: c.accent }]}>绑定</Text>
          </Pressable>
        </View>
        {hosts.length === 0 ? (
          <Empty text="暂无设备，点右上角绑定新设备。" />
        ) : (
          <View style={styles.deviceGrid}>
            {hosts.map((host) => {
              const connected = connectedIds.includes(host.id);
              return (
                <View key={host.id} style={[styles.deviceCard, { backgroundColor: c.surface }]}>
                  <View style={styles.deviceCardHeader}>
                    <View
                      style={[
                        styles.deviceDot,
                        {
                          backgroundColor: connected
                            ? c.success
                            : host.online
                              ? c.warning
                              : c.muted,
                        },
                      ]}
                    />
                    <Text style={[styles.deviceName, { color: c.text }]} numberOfLines={1}>
                      {host.displayName || host.hostname}
                    </Text>
                    <Pressable
                      style={styles.deviceAction}
                      onPress={() => {
                        setRenameTarget(host);
                        setRenameValue(host.displayName || host.hostname);
                      }}
                      hitSlop={6}
                      accessibilityLabel="重命名设备"
                    >
                      <Pencil color={c.muted} size={13} />
                    </Pressable>
                    <Pressable
                      style={styles.deviceAction}
                      onPress={() => {
                        Alert.alert(
                          "移除设备",
                          `确定移除 ${host.displayName || host.hostname}？移除后可重新绑定。`,
                          [
                            { text: "取消", style: "cancel" },
                            {
                              text: "移除",
                              style: "destructive",
                              onPress: () => onRemoveHost(host),
                            },
                          ],
                        );
                      }}
                      hitSlop={6}
                      accessibilityLabel="移除设备"
                    >
                      <Trash2 color={c.muted} size={13} />
                    </Pressable>
                  </View>
                  <Text style={[styles.deviceMeta, { color: c.muted }]} numberOfLines={1}>
                    {connected ? "已连接" : host.online ? "在线" : "离线"} · {host.os} · {host.arch}
                  </Text>
                </View>
              );
            })}
          </View>
        )}

        <Text style={[styles.sectionLabel, { color: c.muted }]}>偏好</Text>
        <View style={[styles.prefsCard, { backgroundColor: c.surface }]}>
          <Setting
            title="深色模式"
            description="默认亮色；需要时再开启。"
            value={dark}
            onChange={onThemeToggle}
            icon={dark ? <Moon color={c.accent} size={19} /> : <Sun color={c.accent} size={19} />}
          />
          <View style={styles.colorRow}>
            <View style={styles.flex}>
              <Text style={[styles.colorTitle, { color: c.text }]}>主题色</Text>
              <Text style={[styles.colorDesc, { color: c.muted }]}>应用全局的主色调</Text>
            </View>
            <View style={styles.swatches}>
              {accentThemes.map((theme) => {
                const active = themeColor === theme.key;
                return (
                  <Pressable
                    key={theme.key}
                    onPress={() => onThemeColorChange(theme.key)}
                    hitSlop={6}
                    accessibilityLabel={`主题色 ${theme.name}`}
                    accessibilityState={{ selected: active }}
                    style={[
                      styles.swatch,
                      { backgroundColor: theme.light.accent },
                      active && styles.swatchActive,
                    ]}
                  >
                    {active && <Check color="#fff" size={13} strokeWidth={3} />}
                  </Pressable>
                );
              })}
              <Pressable
                onPress={() => {
                  colorSnapshotRef.current = themeCustomColor;
                  setPickedColor(themeCustomColor);
                  setColorDrawerOpen(true);
                }}
                hitSlop={6}
                accessibilityLabel="自定义主题色"
                accessibilityState={{ selected: themeColor === "custom" }}
                style={[styles.swatch, styles.customSwatch, themeColor === "custom" && styles.swatchActive]}
              >
                <Palette color={themeColor === "custom" ? themeCustomColor : "#9ca3af"} size={13} strokeWidth={2.2} />
              </Pressable>
            </View>
            <View style={[styles.colorDivider, { backgroundColor: c.border }]} />
          </View>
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

      <BottomSheet
        visible={bindDrawerOpen}
        title="绑定新设备"
        onClose={() => setBindDrawerOpen(false)}
      >
        <View style={styles.bindDrawerContent}>
          <Text style={[styles.bindHint, { color: c.muted }]}>
            在目标机器上启动 lay-connector，终端会显示配对码，输入后确认绑定。
          </Text>
          <TextInput
            style={[styles.field, { color: c.text, borderColor: c.border }]}
            value={pairingCode}
            onChangeText={onPairingChange}
            placeholder="输入配对码"
            placeholderTextColor={c.muted}
            autoCapitalize="none"
            autoFocus
          />
          <Pressable
            style={[
              styles.bindButton,
              { backgroundColor: pairingCode.trim() ? c.accent : c.selected },
            ]}
            disabled={!pairingCode.trim()}
            onPress={() => {
              onPair();
              setBindDrawerOpen(false);
            }}
            accessibilityLabel="确认绑定"
          >
            <Text style={styles.bindButtonText}>确认绑定</Text>
          </Pressable>
        </View>
      </BottomSheet>

      <BottomSheet
        visible={colorDrawerOpen}
        title="自定义主题色"
        onClose={() => setColorDrawerOpen(false)}
        scrollEnabled={false}
        footer={
          <ActionButtons
            cancelLabel="取消"
            confirmLabel="应用颜色"
            onCancel={() => {
              onThemeColorChange("custom", colorSnapshotRef.current);
              setPickedColor(colorSnapshotRef.current);
              setColorDrawerOpen(false);
            }}
            onConfirm={() => setColorDrawerOpen(false)}
          />
        }
      >
        <View style={styles.colorDrawerContent}>
          <ColorPickerPanel
            value={pickedColor}
            onColorChange={(hex) => {
              setPickedColor(hex);
              onThemeColorChange("custom", hex);
            }}
          />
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
  deviceSectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 12,
  },
  bindEntry: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4 },
  bindEntryText: { fontSize: 13, fontWeight: "700" },
  deviceGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  deviceCard: {
    width: "48.2%",
    flexGrow: 1,
    borderRadius: 12,
    padding: 10,
    gap: 5,
  },
  deviceCardHeader: { flexDirection: "row", alignItems: "center", gap: 5 },
  deviceDot: { width: 6, height: 6, borderRadius: 3 },
  deviceName: { flex: 1, fontSize: 13, fontWeight: "700" },
  deviceMeta: { fontSize: 10 },
  deviceAction: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  bindDrawerContent: { gap: 12, paddingTop: 4, paddingBottom: 8, paddingHorizontal: 20 },
  bindHint: { fontSize: 12, lineHeight: 18 },
  bindButton: {
    minHeight: 44,
    borderRadius: radii.button,
    alignItems: "center",
    justifyContent: "center",
  },
  bindButtonText: { color: "#fff", fontWeight: "700" },
  sectionLabel: {
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.4,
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
  colorRow: {
    minHeight: 66,
    paddingHorizontal: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  flex: { flex: 1 },
  colorTitle: { fontSize: 16, fontWeight: "700" },
  colorDesc: { fontSize: 13, lineHeight: 19 },
  swatches: { flexDirection: "row", alignItems: "center", gap: 9 },
  swatch: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: "transparent",
  },
  swatchActive: { borderColor: "rgba(127,127,127,0.4)" },
  customSwatch: {
    backgroundColor: "rgba(127,127,127,0.12)",
    borderStyle: "dashed",
    borderColor: "rgba(127,127,127,0.45)",
  },
  colorDrawerContent: { paddingHorizontal: 20 },
  colorDivider: {
    position: "absolute",
    left: 15,
    right: 0,
    bottom: 0,
    height: StyleSheet.hairlineWidth,
  },
  appFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
  },
  appVersion: { fontSize: 12 },
  updateAction: { fontSize: 12, fontWeight: "700" },
});
