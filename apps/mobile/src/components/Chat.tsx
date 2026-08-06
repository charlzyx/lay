import {
  ArrowLeft,
  ChevronDown,
  ImagePlus,
  SendHorizontal,
  Settings2,
  Square,
  X,
} from "lucide-react-native";
import {
  Animated,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type {
  ChatMessage,
  ContextUsage,
  ModelOption,
  PromptImage,
  ThinkingLevel,
} from "../domain/types";
import { useEffect, useState } from "react";
import { radii, useColors } from "../theme";
import { Chip } from "./Chip";
import { Empty } from "./Empty";
import { LoadingDots } from "./LoadingDots";
import { MessageBubble } from "./MessageBubble";

export function Chat({
  connected,
  sessionAttached,
  streaming,
  streamKey,
  directory,
  messages,
  input,
  images,
  listRef,
  onBack,
  onInputChange,
  onPickImage,
  onRemoveImage,
  onSend,
  onStop,
  onInsertMessage,
  queuedSteering,
  queuedFollowUp,
  model,
  thinkingLevel,
  models,
  thinkingLevels,
  contextUsage,
  compacting,
  loadingHistory,
  onSelectModel,
  onSelectThinkingLevel,
  onCompact,
}: {
  connected: boolean;
  sessionAttached: boolean;
  streaming: boolean;
  streamKey: string;
  directory: string;
  messages: ChatMessage[];
  input: string;
  images: PromptImage[];
  listRef: React.RefObject<FlatList<ChatMessage> | null>;
  onBack: () => void;
  onInputChange: (v: string) => void;
  onPickImage: () => void;
  onRemoveImage: (uri: string) => void;
  onSend: (behavior?: "steer" | "followUp") => void;
  onStop: () => void;
  onInsertMessage: (message: ChatMessage) => void;
  queuedSteering: string[];
  queuedFollowUp: string[];
  model: ModelOption | null;
  thinkingLevel: ThinkingLevel | null;
  models: ModelOption[];
  thinkingLevels: ThinkingLevel[];
  contextUsage: ContextUsage | null;
  compacting: boolean;
  loadingHistory: boolean;
  onSelectModel: (model: string) => void;
  onSelectThinkingLevel: (level: ThinkingLevel) => void;
  onCompact: () => void;
}) {
  const c = useColors();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const connection = sessionAttached
    ? { color: c.success, label: "可对话" }
    : connected
      ? { color: c.warning, label: "正在连接会话" }
      : { color: c.muted, label: "连接已断开" };
  const [pulse] = useState(() => new Animated.Value(1));

  useEffect(() => {
    pulse.stopAnimation();
    pulse.setValue(1);
    if (!connected) return;
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.45, duration: 900, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 900, useNativeDriver: true }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [connected, pulse]);

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <View style={[styles.header, { borderBottomColor: c.border }]}>
        <Pressable style={styles.iconBtn} onPress={onBack} accessibilityLabel="返回会话列表">
          <ArrowLeft color={c.text} size={21} />
        </Pressable>
        <View style={styles.headerMeta}>
          <Text style={[styles.headerDir, { color: c.muted }]} numberOfLines={1}>
            {directory || "会话"}
          </Text>
          <Text style={[styles.controlSummary, { color: c.text }]} numberOfLines={1}>
            {model ? `${model.provider}/${model.id}` : "正在读取模型"} · {thinkingLevel || "—"}
          </Text>
        </View>
        <View style={styles.headerStatus}>
          <View
            style={styles.connectionStatus}
            accessibilityLabel={`连接状态：${connection.label}`}
          >
            <Animated.View
              style={[
                styles.statusDot,
                {
                  backgroundColor: connection.color,
                  opacity: pulse,
                  transform: [
                    { scale: pulse.interpolate({ inputRange: [0.45, 1], outputRange: [0.78, 1] }) },
                  ],
                },
              ]}
            />
          </View>
          {contextUsage && (
            <View style={[styles.contextBadge, { backgroundColor: c.selected }]}>
              <Text style={[styles.contextBadgeText, { color: c.accent }]}>
                {contextUsage.percent == null ? "—" : `${contextUsage.percent.toFixed(1)}%`}
              </Text>
            </View>
          )}
        </View>
      </View>

      <FlatList
        ref={listRef}
        style={styles.list}
        contentContainerStyle={styles.messages}
        data={messages}
        keyExtractor={(item) => item.id}
        renderItem={({ item, index }) => {
          const queued = queuedSteering.includes(item.text)
            ? "steer"
            : queuedFollowUp.includes(item.text)
              ? "followUp"
              : undefined;
          const prev = messages[index - 1];
          const compact = prev != null && prev.role === item.role;
          return (
            <MessageBubble
              message={item}
              streaming={streaming}
              streamKey={streamKey}
              queued={queued}
              compact={compact}
              onInsertMessage={onInsertMessage}
            />
          );
        }}
        ListEmptyComponent={
          loadingHistory ? (
            <LoadingDots label="正在加载会话历史…" />
          ) : (
            <Empty text="输入一条消息开始对话。" />
          )
        }
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: !streaming })}
      />

      <View style={styles.composer}>
        {settingsOpen && (
          <View style={[styles.settingsDrawer, { backgroundColor: c.surface }]}>
            <View style={styles.drawerHeader}>
              <Text style={[styles.drawerTitle, { color: c.text }]}>会话设置</Text>
              <Pressable onPress={() => setSettingsOpen(false)} accessibilityLabel="关闭会话设置">
                <ChevronDown color={c.muted} size={20} />
              </Pressable>
            </View>
            <Text style={[styles.drawerLabel, { color: c.muted }]}>模型</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chips}
            >
              {models.map((item) => {
                const value = `${item.provider}/${item.id}`;
                return (
                  <Chip
                    key={value}
                    active={model?.provider === item.provider && model.id === item.id}
                    label={item.id}
                    onPress={() => onSelectModel(value)}
                  />
                );
              })}
            </ScrollView>
            <Text style={[styles.drawerLabel, { color: c.muted }]}>思考强度</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chips}
            >
              {thinkingLevels.map((level) => (
                <Chip
                  key={level}
                  active={thinkingLevel === level}
                  label={level}
                  onPress={() => onSelectThinkingLevel(level)}
                />
              ))}
            </ScrollView>
            <View style={styles.drawerFooter}>
              <Text style={[styles.drawerUsage, { color: c.muted }]}>
                上下文 {contextUsage?.tokens ?? "—"}/{contextUsage?.contextWindow ?? "—"}
              </Text>
              <Pressable
                style={[styles.compactButton, { backgroundColor: c.surface }]}
                onPress={onCompact}
                disabled={!connected || streaming || compacting}
                accessibilityLabel="压缩上下文"
              >
                <Text style={{ color: !connected || streaming || compacting ? c.muted : c.accent }}>
                  {compacting ? "压缩中…" : "压缩上下文"}
                </Text>
              </Pressable>
            </View>
          </View>
        )}
        {images.length > 0 && (
          <ScrollView horizontal contentContainerStyle={styles.attachments}>
            {images.map((image) => (
              <View key={image.uri}>
                <Image source={{ uri: image.uri }} style={styles.thumb} />
                <Pressable
                  style={[styles.remove, { backgroundColor: c.text }]}
                  onPress={() => onRemoveImage(image.uri)}
                >
                  <X color={c.background} size={13} />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        )}
        <View style={[styles.inputBox, { backgroundColor: c.surface, borderColor: c.border }]}>
          <Pressable
            style={styles.attachBtn}
            onPress={() => setSettingsOpen((open) => !open)}
            accessibilityLabel="会话设置"
          >
            <Settings2 color={settingsOpen ? c.accent : c.muted} size={21} strokeWidth={1.8} />
          </Pressable>
          <Pressable
            style={styles.imageBtn}
            onPress={onPickImage}
            disabled={streaming}
            accessibilityLabel="添加图片"
          >
            <ImagePlus color={c.muted} size={19} strokeWidth={1.8} />
          </Pressable>
          <TextInput
            style={[styles.input, { color: c.text }]}
            value={input}
            onChangeText={onInputChange}
            placeholder={streaming ? "回复中，发送排队" : "问点什么…"}
            placeholderTextColor={c.muted}
            multiline
            textAlignVertical="center"
            returnKeyType="send"
            onSubmitEditing={() => onSend("followUp")}
          />
          {streaming ? (
            <Pressable
              style={styles.sendBtn}
              onPress={onStop}
              hitSlop={6}
              accessibilityLabel="停止生成"
            >
              <Square color={c.error} size={18} strokeWidth={2.4} />
            </Pressable>
          ) : (
            <Pressable
              style={[styles.sendBtn, { backgroundColor: c.accent }]}
              onPress={() => onSend("followUp")}
              accessibilityLabel="发送消息"
            >
              <SendHorizontal color="#fff" size={19} strokeWidth={2.1} />
            </Pressable>
          )}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    minHeight: 58,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerDir: { fontSize: 13 },
  headerMeta: { flex: 1, gap: 2 },
  controlSummary: { fontSize: 12, fontWeight: "700" },
  headerStatus: { flexDirection: "row", alignItems: "center", gap: 7 },
  connectionStatus: { width: 20, height: 20, alignItems: "center", justifyContent: "center" },
  statusDot: { width: 9, height: 9, borderRadius: 5 },
  contextBadge: { borderRadius: radii.pill, paddingHorizontal: 8, paddingVertical: 4 },
  contextBadgeText: { fontSize: 11, fontWeight: "700" },
  iconBtn: { width: 42, height: 42, alignItems: "center", justifyContent: "center" },
  list: { flex: 1 },
  messages: { flexGrow: 1, paddingHorizontal: 14, paddingVertical: 18 },
  composer: { paddingHorizontal: 14, paddingTop: 8, paddingBottom: 12, gap: 9 },
  settingsDrawer: { borderRadius: 18, padding: 14, gap: 9 },
  drawerHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  drawerTitle: { fontSize: 15, fontWeight: "700" },
  drawerLabel: { fontSize: 12, fontWeight: "600" },
  drawerFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  drawerUsage: { flex: 1, fontSize: 11 },
  chips: { gap: 7 },
  compactButton: {
    borderRadius: radii.button,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  attachments: { gap: 8, paddingHorizontal: 4 },
  thumb: { width: 58, height: 58, borderRadius: 10 },
  remove: {
    position: "absolute",
    top: -5,
    right: -5,
    width: 19,
    height: 19,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  inputBox: {
    minHeight: 54,
    maxHeight: 150,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 27,
    paddingLeft: 4,
    paddingRight: 5,
    flexDirection: "row",
    alignItems: "flex-end",
  },
  attachBtn: { width: 40, height: 52, alignItems: "center", justifyContent: "center" },
  imageBtn: { width: 34, height: 52, alignItems: "center", justifyContent: "center" },
  input: {
    flex: 1,
    minHeight: 52,
    maxHeight: 132,
    fontSize: 14,
    lineHeight: 20,
    paddingVertical: 13,
  },
  sendBtn: {
    width: 44,
    height: 44,
    marginBottom: 4,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
});
