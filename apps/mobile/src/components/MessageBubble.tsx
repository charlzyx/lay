import * as Clipboard from "expo-clipboard";
import { Check, ChevronRight, Clock, Copy, Zap } from "lucide-react-native";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Alert, Image, Pressable, StyleSheet, Text, View, type AlertButton } from "react-native";
import type { ChatMessage, ToolCall, ToolResult } from "../domain/types";
import { useColors } from "../theme";
import { Markdown } from "./Markdown";

function CopyButton({ text }: { text: string }) {
  const c = useColors();
  const [copied, setCopied] = useState(false);
  const copy = useCallback(() => {
    Clipboard.setStringAsync(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }, [text]);
  return (
    <Pressable onPress={copy} hitSlop={6} style={styles.copyBtn}>
      {copied ? (
        <Check color={c.success} size={12} strokeWidth={2} />
      ) : (
        <Copy color={c.muted} size={12} strokeWidth={1.8} />
      )}
      <Text style={{ color: copied ? c.success : c.muted, fontSize: 10, fontWeight: "600" }}>
        {copied ? "已复制" : "复制"}
      </Text>
    </Pressable>
  );
}

function ToolBubble({ text }: { text: string }) {
  const c = useColors();
  const [expanded, setExpanded] = useState(false);
  const isShort = text.length <= 80;
  return (
    <Pressable style={styles.toolWrap} onPress={() => !isShort && setExpanded((v) => !v)}>
      <Text
        style={[styles.toolText, { color: c.muted }]}
        numberOfLines={expanded || isShort ? undefined : 1}
      >
        {text}
      </Text>
    </Pressable>
  );
}

function ReasoningSection({ text }: { text: string }) {
  const c = useColors();
  const [expanded, setExpanded] = useState(false);
  return (
    <Pressable style={styles.reasoningWrap} onPress={() => setExpanded((v) => !v)}>
      <View style={styles.reasoningHeading}>
        <Text style={[styles.reasoningLabel, { color: c.muted }]}>思考过程</Text>
        <ChevronRight
          color={c.muted}
          size={15}
          strokeWidth={1.8}
          style={expanded ? styles.chevronOpen : undefined}
        />
      </View>
      {expanded && <Text style={[styles.reasoningText, { color: c.muted }]}>{text}</Text>}
    </Pressable>
  );
}

const MAX_TOOL_OUTPUT_CHARS = 24_000;

function ToolCallSection({ call, result }: { call: ToolCall; result?: ToolResult }) {
  const c = useColors();
  const [expanded, setExpanded] = useState(false);
  const isError = result?.isError === true || call.status === "failed";
  const inputStr = JSON.stringify(call.input);
  const preview = inputStr.length > 80 ? `${inputStr.slice(0, 80)}…` : inputStr;
  const statusLabel =
    call.status === "in_progress" ? "运行中" :
    call.status === "pending" ? "等待" :
    call.status === "failed" ? "失败" :
    call.status === "cancelled" ? "已取消" :
    call.status === "completed" ? "完成" : "";
  const output = result?.text || "";
  const outputText = output.length > MAX_TOOL_OUTPUT_CHARS
    ? `${output.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n…输出已截断…`
    : output;
  return (
    <View style={[styles.toolCallWrap, { borderColor: isError ? c.error : c.border }]}>
      <Pressable style={styles.toolCallHeading} onPress={() => setExpanded((v) => !v)}>
        <Text style={[styles.toolCallName, { color: isError ? c.error : c.success }]} numberOfLines={1}>
          {call.toolName}
        </Text>
        {preview ? (
          <Text style={[styles.toolCallPreview, { color: c.muted }]} numberOfLines={1}>
            {preview}
          </Text>
        ) : null}
        {statusLabel ? <Text style={[styles.toolCallStatus, { color: isError ? c.error : c.muted }]}>{statusLabel}</Text> : null}
        <ChevronRight
          color={c.muted}
          size={14}
          strokeWidth={1.8}
          style={expanded ? styles.chevronOpen : undefined}
        />
      </Pressable>
      {expanded ? (
        <View style={[styles.toolCallBody, { borderTopColor: isError ? c.error : c.border }]}>
          <Text selectable style={[styles.toolCallJson, { color: c.muted }]}>
            {JSON.stringify(call.input, null, 2)}
          </Text>
          {result ? (
            <Text selectable style={[styles.toolCallResult, { color: isError ? c.error : c.muted }]}>
              {outputText || (isError ? "（无输出）" : call.status === "in_progress" ? "（执行中）" : "（空结果）")}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export const MessageBubble = memo(function MessageBubble({
  message,
  streaming,
  streamKey,
  queued,
  compact = false,
  onInsertMessage,
  onEditMessage,
  onFetchRemote,
}: {
  message: ChatMessage;
  streaming: boolean;
  streamKey: string;
  queued?: "steer" | "followUp";
  compact?: boolean;
  onInsertMessage?: (message: ChatMessage) => void;
  onEditMessage?: (message: ChatMessage) => void;
  onFetchRemote?: (path: string) => Promise<string>;
}) {
  const c = useColors();
  const { role, text: body, images, reasoning, toolCalls, toolResults } = message;
  const isCurrentStream = streaming && message.id === streamKey;
  const isQueued = Boolean(queued);
  const [showCopy, setShowCopy] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);
  const revealCopy = useCallback(() => {
    setShowCopy(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setShowCopy(false), 3000);
  }, []);
  if (role === "tool") return <ToolBubble text={body} />;
  if (role === "system")
    return (
      <View style={[styles.systemWrap, { borderColor: c.border, backgroundColor: c.surface }]}>
        <Text style={[styles.systemLabel, { color: c.accent }]}>客户端渲染约定</Text>
        <Text style={[styles.systemText, { color: c.muted }]}>{body}</Text>
      </View>
    );

  const isUser = role === "user";
  const handleUserLongPress = useCallback(() => {
    if (!body) return;
    const actions: AlertButton[] = [
      {
        text: "复制",
        onPress: () => {
          Clipboard.setStringAsync(body);
        },
      },
    ];
    if (onEditMessage && queued !== "steer") {
      actions.push({ text: "编辑", onPress: () => onEditMessage(message) });
    }
    actions.push({ text: "取消", style: "cancel" });
    Alert.alert("消息操作", undefined, actions);
  }, [body, message, onEditMessage, queued]);
  return (
    <Pressable
      style={[
        styles.bubbleWrap,
        compact && styles.bubbleWrapCompact,
        { paddingTop: 10 },
        isUser ? styles.userWrap : styles.assistantWrap,
      ]}
      onLongPress={
        isUser ? handleUserLongPress : body ? revealCopy : undefined
      }
    >
      <View
        style={[
          styles.bubble,
          isUser ? styles.userBubble : styles.assistantBubble,
          isQueued && styles.queuedBubble,
        ]}
      >
        {isUser && queued === "steer" && (
          <View style={styles.queuedTag}>
            <Zap color={c.warning} size={11} strokeWidth={2.2} />
            <Text style={[styles.queuedTagText, { color: c.warning }]}>插队中</Text>
          </View>
        )}
        {isUser && queued === "followUp" && (
          <Pressable
            style={styles.queuedTag}
            onPress={() => onInsertMessage?.(message)}
            hitSlop={6}
            accessibilityLabel="调整方向（切换为插队）"
          >
            <Clock color={c.warning} size={11} strokeWidth={2} />
            <Text style={[styles.queuedTagText, { color: c.warning }]}>排队中 · 点击切换插队</Text>
          </Pressable>
        )}
        {!isUser && reasoning ? <ReasoningSection text={reasoning} /> : null}
        {!isUser && toolCalls?.length ? (
          <View style={styles.toolCallList}>
            {toolCalls.map((call) => (
              <ToolCallSection
                key={call.toolCallId}
                call={call}
                result={toolResults?.find((r) => r.toolCallId === call.toolCallId)}
              />
            ))}
          </View>
        ) : null}
        {isUser ? (
          <>
            {images?.length ? (
              <View style={styles.images}>
                {images.map((uri) => (
                  <Image
                    key={uri}
                    source={{ uri }}
                    style={styles.image}
                    accessibilityLabel="已附加图片"
                  />
                ))}
              </View>
            ) : null}
            {body ? (
              <Text selectable style={[styles.bodyText, { color: c.text }]}>
                {body}
              </Text>
            ) : null}
          </>
        ) : body ? (
          <Markdown value={body} onFetchRemote={onFetchRemote} />
        ) : null}
      </View>
      {!isUser && body && showCopy ? (
        <View style={styles.actions}>
          <CopyButton text={body} />
        </View>
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  bubbleWrap: { width: "100%", marginVertical: 4 },
  bubbleWrapCompact: { marginVertical: 1 },
  userWrap: { alignItems: "flex-end", paddingLeft: 48 },
  assistantWrap: { alignItems: "stretch", paddingLeft: 4 },
  bubble: { paddingHorizontal: 12, paddingVertical: 9 },
  userBubble: { alignSelf: "flex-end", maxWidth: "88%", borderRadius: 10 },
  assistantBubble: { alignSelf: "stretch", width: "100%", borderRadius: 0 },
  queuedBubble: { opacity: 0.45 },
  queuedTag: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    alignSelf: "flex-end",
    marginBottom: 2,
  },
  queuedTagText: { fontSize: 10, fontWeight: "700" },
  images: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 8 },
  image: { width: 92, height: 92, borderRadius: 4 },
  bodyText: { fontSize: 15, lineHeight: 23 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 12, paddingRight: 4, paddingTop: 2 },
  copyBtn: { flexDirection: "row", alignItems: "center", gap: 5 },
  systemWrap: {
    width: "100%",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginVertical: 6,
  },
  systemLabel: { fontSize: 11, fontWeight: "700", marginBottom: 4 },
  systemText: { fontSize: 12, lineHeight: 17, fontStyle: "italic" },
  toolWrap: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginHorizontal: 0,
    marginVertical: 3,
    borderRadius: 8,
  },
  toolText: { fontSize: 12, fontFamily: "monospace" },
  toolCallList: { gap: 6, marginBottom: 8 },
  toolCallWrap: { borderWidth: 1, borderRadius: 8, overflow: "hidden" },
  toolCallHeading: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 7 },
  toolCallName: { fontFamily: "monospace", fontWeight: "600", fontSize: 12, flexShrink: 0, maxWidth: "38%" },
  toolCallPreview: { flex: 1, fontSize: 11, fontFamily: "monospace" },
  toolCallBody: { paddingHorizontal: 10, paddingVertical: 8, borderTopWidth: 1 },
  toolCallJson: { fontSize: 11, fontFamily: "monospace", lineHeight: 16 },
  toolCallResult: { fontSize: 12, fontFamily: "monospace", lineHeight: 17, marginTop: 6 },
  toolCallStatus: { fontSize: 10, fontWeight: "600", marginLeft: 4 },
  reasoningWrap: { paddingVertical: 7, marginBottom: 7, borderRadius: 8 },
  reasoningLabel: { fontSize: 12, fontWeight: "600" },
  reasoningHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  chevronOpen: { transform: [{ rotate: "90deg" }] },
  reasoningText: { fontSize: 13, lineHeight: 19, marginTop: 4, fontStyle: "italic" },
});
