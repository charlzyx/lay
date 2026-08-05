import * as Clipboard from "expo-clipboard";
import { Check, ChevronRight, Copy } from "lucide-react-native";
import { memo, useCallback, useState } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import type { ChatMessage } from "../domain/types";
import { useColors } from "../theme";
import { LoadingDots } from "./LoadingDots";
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
    <Pressable onPress={copy} hitSlop={8} style={styles.copyBtn}>
      {copied ? (
        <Check color={c.success} size={15} strokeWidth={2} />
      ) : (
        <Copy color={c.muted} size={15} strokeWidth={1.8} />
      )}
      <Text style={{ color: copied ? c.success : c.muted, fontSize: 12, fontWeight: "600" }}>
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

export const MessageBubble = memo(function MessageBubble({
  message,
  streaming,
  streamKey,
}: {
  message: ChatMessage;
  streaming: boolean;
  streamKey: string;
}) {
  const c = useColors();
  const { role, text: body, images, reasoning } = message;
  const isCurrentStream = streaming && message.id === streamKey;

  if (role === "tool") return <ToolBubble text={body} />;
  if (role === "system")
    return (
      <View style={styles.systemWrap}>
        <Text style={[styles.systemText, { color: c.muted }]}>{body}</Text>
      </View>
    );

  const isUser = role === "user";
  return (
    <View style={[styles.bubbleWrap, isUser ? styles.userWrap : styles.assistantWrap]}>
      <View style={[styles.bubble, isUser ? styles.userBubble : styles.assistantBubble]}>
        <Text style={[styles.roleLabel, { color: c.muted }]}>{isUser ? "你" : "Pi"}</Text>
        {!isUser && reasoning ? <ReasoningSection text={reasoning} /> : null}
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
          <Markdown value={body} />
        ) : isCurrentStream ? (
          <LoadingDots label="Pi 正在思考" />
        ) : null}
      </View>
      {!isUser && body ? (
        <View style={styles.actions}>
          <CopyButton text={body} />
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  bubbleWrap: { width: "100%", marginVertical: 4 },
  userWrap: { alignItems: "flex-end", paddingLeft: 48 },
  assistantWrap: { alignItems: "stretch" },
  bubble: { paddingHorizontal: 12, paddingVertical: 9 },
  userBubble: { alignSelf: "flex-end", maxWidth: "88%", borderRadius: 10 },
  assistantBubble: { alignSelf: "stretch", width: "100%", borderRadius: 0 },
  images: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 8 },
  image: { width: 92, height: 92, borderRadius: 4 },
  roleLabel: { fontSize: 11, fontWeight: "600", marginBottom: 4, textTransform: "uppercase" },
  bodyText: { fontSize: 15, lineHeight: 23 },
  actions: { flexDirection: "row", gap: 12, paddingHorizontal: 4, paddingTop: 2 },
  copyBtn: { flexDirection: "row", alignItems: "center", gap: 5 },
  systemWrap: { alignItems: "center", paddingVertical: 6 },
  systemText: { fontSize: 12, fontStyle: "italic" },
  toolWrap: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginHorizontal: 0,
    marginVertical: 3,
    borderRadius: 8,
  },
  toolText: { fontSize: 12, fontFamily: "monospace" },
  reasoningWrap: { paddingVertical: 7, marginBottom: 7, borderRadius: 8 },
  reasoningLabel: { fontSize: 12, fontWeight: "600" },
  reasoningHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  chevronOpen: { transform: [{ rotate: "90deg" }] },
  reasoningText: { fontSize: 13, lineHeight: 19, marginTop: 4, fontStyle: "italic" },
});
