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
  ModelOption,
  PromptImage,
  ThinkingLevel,
} from "../domain/types";
import { useEffect, useRef, useState } from "react";
import { useColors } from "../theme";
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
  sessionId,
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
  onEditMessage,
  onFetchRemote,
  queuedFollowUp,
  steeringMessages,
  model,
  thinkingLevel,
  configOptions,
  loadingHistory,
  onSelectConfig,
  autoOpenSettings,
}: {
  connected: boolean;
  sessionAttached: boolean;
  streaming: boolean;
  streamKey: string;
  directory: string;
  sessionId: string;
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
  onEditMessage: (message: ChatMessage) => void;
  onFetchRemote?: (path: string) => Promise<string>;
  queuedFollowUp: string[];
  steeringMessages: string[];
  model: ModelOption | null;
  thinkingLevel: ThinkingLevel | null;
  configOptions: import("../domain/acp").AcpConfigOption[];
  loadingHistory: boolean;
  onSelectConfig: (configId: string, value: string) => void;
  autoOpenSettings?: boolean;
}) {
  const c = useColors();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const didAutoOpenRef = useRef(false);
  // 创建会话后首次弹起设置面板，方便立即选择模型/配置；
  // 只在本次会话（sessionId 变化）首次加载 configOptions 后触发一次。
  useEffect(() => {
    if (!autoOpenSettings || didAutoOpenRef.current) return;
    if (loadingHistory) return;
    if (configOptions.length === 0) return;
    didAutoOpenRef.current = true;
    setSettingsOpen(true);
  }, [autoOpenSettings, loadingHistory, configOptions.length, sessionId]);
  const connection = sessionAttached
    ? { color: c.success, label: "可对话" }
    : connected
      ? { color: c.warning, label: "正在连接会话" }
      : { color: c.muted, label: "连接已断开" };
  const [pulse] = useState(() => new Animated.Value(1));
  const nearBottomRef = useRef(true);
  const didInitialScrollRef = useRef(false);
  const [showLatest, setShowLatest] = useState(false);

  useEffect(() => {
    nearBottomRef.current = true;
    didInitialScrollRef.current = false;
    setShowLatest(false);
  }, [sessionId]);

  // 进入会话后首次有消息时，滚到底部展示最新消息（等布局完成）
  useEffect(() => {
    if (didInitialScrollRef.current || messages.length === 0) return;
    didInitialScrollRef.current = true;
    const timer = setTimeout(() => {
      listRef.current?.scrollToEnd({ animated: false });
    }, 60);
    return () => clearTimeout(timer);
  }, [messages.length]);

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
          {messages.some(
            (m) =>
              m.role === "system" &&
              (m.text.startsWith("[Lay 客户端渲染约定]") ||
                m.id.endsWith(":conventions")),
          ) ? (
            <View
              style={[styles.conventionsDot, { backgroundColor: "#a78bfa" }]}
              accessibilityLabel="渲染约定已注入"
            />
          ) : null}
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
        </View>
      </View>

      <FlatList
        ref={listRef}
        style={styles.list}
        contentContainerStyle={styles.messages}
        data={messages}
        keyExtractor={(item) => item.id}
        renderItem={({ item, index }) => {
          const queued: "steer" | "followUp" | undefined = streaming
            ? steeringMessages.includes(item.id)
              ? "steer"
              : queuedFollowUp.includes(item.id)
                ? "followUp"
                : undefined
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
              onEditMessage={onEditMessage}
              onFetchRemote={onFetchRemote}
            />
          );
        }}
        ListEmptyComponent={
          loadingHistory ? (
            <LoadingDots label="正在加载会话…" />
          ) : (
            <Empty text="输入一条消息开始对话。" />
          )
        }
        onScrollBeginDrag={() => {
          // 用户手动滚动是最高优先级：一旦拖动，暂停自动跟随。
          nearBottomRef.current = false;
        }}
        onScroll={({ nativeEvent }) => {
          const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
          const distance = contentSize.height - (contentOffset.y + layoutMeasurement.height);
          const nearBottom = distance < 96;
          nearBottomRef.current = nearBottom;
          // 直接按当前位置决定按钮显隐，不依赖状态切换，避免中间不出现/底部不隐藏。
          setShowLatest(!nearBottom);
        }}
        scrollEventThrottle={16}
        onContentSizeChange={() => {
          // 仅当用户已位于底部，且 AI 正在回复时才自动跟随；
          // 用户手动滚动位置优先，不在底部绝不自动滚。
          if (streaming && nearBottomRef.current) {
            listRef.current?.scrollToEnd({ animated: false });
          }
        }}
      />
      {showLatest && messages.length > 0 ? (
        <Pressable
          style={[styles.latestButton, { backgroundColor: c.accent }]}
          onPress={() => {
            nearBottomRef.current = true;
            setShowLatest(false);
            listRef.current?.scrollToEnd({ animated: true });
          }}
          accessibilityLabel="跳转到最新消息"
        >
          <ChevronDown color={c.background} size={16} />
          <Text style={[styles.latestText, { color: c.background }]}>最新消息</Text>
        </Pressable>
      ) : null}

      <View style={styles.composer}>
        {settingsOpen && (
          <View style={[styles.settingsDrawer, { backgroundColor: c.surface }]}>
            <View style={styles.drawerHeader}>
              <Text style={[styles.drawerTitle, { color: c.text }]}>会话设置</Text>
              <Pressable onPress={() => setSettingsOpen(false)} accessibilityLabel="关闭会话设置">
                <ChevronDown color={c.muted} size={20} />
              </Pressable>
            </View>
            {configOptions.map((item) => (
              <View key={item.id}>
                <Text style={[styles.drawerLabel, { color: c.muted }]}>{item.name}</Text>
                <View style={styles.configChips}>
                  {item.options.map((option) => {
                    const value = option.value;
                    return (
                      <Chip
                        key={value}
                        active={item.currentValue === value}
                        label={option.name || value}
                        onPress={() => onSelectConfig(item.id, value)}
                      />
                    );
                  })}
                </View>
              </View>
            ))}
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
          <View style={styles.inputActions}>
            {streaming && (
              <Pressable
                style={styles.stopBtn}
                onPress={onStop}
                hitSlop={6}
                accessibilityLabel="停止生成"
              >
                <Square color={c.error} size={16} strokeWidth={2.4} />
              </Pressable>
            )}
            <Pressable
              style={[
                styles.sendBtn,
                { backgroundColor: c.accent },
                !input.trim() && images.length === 0 && styles.sendBtnIdle,
              ]}
              onPress={() => onSend("followUp")}
              accessibilityLabel={streaming ? "排队发送消息" : "发送消息"}
            >
              <SendHorizontal color="#fff" size={19} strokeWidth={2.1} />
            </Pressable>
          </View>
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

  iconBtn: { width: 42, height: 42, alignItems: "center", justifyContent: "center" },
  list: { flex: 1 },
  messages: { flexGrow: 1, paddingHorizontal: 14, paddingVertical: 18 },
  composer: { paddingHorizontal: 14, paddingTop: 8, paddingBottom: 12, gap: 9 },
  settingsDrawer: { borderRadius: 18, padding: 14, gap: 9 },
  drawerHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  drawerTitle: { fontSize: 15, fontWeight: "700" },
  drawerLabel: { fontSize: 12, fontWeight: "600" },
  chips: { gap: 7 },
  configChips: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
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
  stopBtn: {
    width: 38,
    height: 44,
    marginBottom: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  inputActions: { flexDirection: "row", alignItems: "center", gap: 2 },
  latestButton: { position: "absolute", right: 14, bottom: 94, flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 14, elevation: 2 },
  latestText: { fontSize: 11, fontWeight: "700" },
  conventionsDot: { width: 8, height: 8, borderRadius: 4, marginRight: 2, alignSelf: "center", textAlign: "center" },

  sendBtnIdle: { opacity: 0.45 },
});
