import * as Clipboard from "expo-clipboard";
import { Check, ChevronRight, Copy } from "lucide-react-native";
import { memo, useCallback, useState } from "react";
import { Image, Pressable, Text, View } from "react-native";
import type { ChatMessage } from "../domain/types";
import { Markdown } from "./Markdown";

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = useCallback(() => {
    Clipboard.setStringAsync(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }, [text]);

  return (
    <Pressable onPress={copy} hitSlop={8} className="flex-row items-center gap-1.5" accessibilityLabel="复制回复">
      {copied ? (
        <Check className="text-success" size={15} strokeWidth={2} />
      ) : (
        <Copy className="text-muted" size={15} strokeWidth={1.8} />
      )}
      <Text className={`text-xs font-semibold ${copied ? "text-success" : "text-muted"}`}>
        {copied ? "已复制" : "复制"}
      </Text>
    </Pressable>
  );
}

function ToolBubble({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const isShort = text.length <= 80;

  return (
    <Pressable
      className="px-2.5 py-1.5 mx-0 my-1 rounded-lg bg-code"
      onPress={() => !isShort && setExpanded((v) => !v)}
    >
      <Text
        className="text-muted text-xs font-mono"
        numberOfLines={expanded || isShort ? undefined : 1}
      >
        {text}
      </Text>
    </Pressable>
  );
}

function ReasoningSection({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <Pressable className="py-1.5 mb-1.5 rounded-lg" onPress={() => setExpanded((v) => !v)}>
      <View className="flex-row items-center justify-between">
        <Text className="text-muted text-xs font-semibold">思考过程</Text>
        <ChevronRight
          className="text-muted"
          size={15}
          strokeWidth={1.8}
          style={expanded ? { transform: [{ rotate: "90deg" }] } : undefined}
        />
      </View>
      {expanded && (
        <Text className="text-muted text-sm leading-5 mt-1 italic">{text}</Text>
      )}
    </Pressable>
  );
}

export const MessageBubble = memo(function MessageBubble({
  message,
}: {
  message: ChatMessage;
}) {
  const { role, text: body, images, reasoning } = message;

  if (role === "tool") return <ToolBubble text={body} />;

  if (role === "system") {
    return (
      <View className="items-center py-1.5">
        <Text className="text-muted text-xs italic">{body}</Text>
      </View>
    );
  }

  const isUser = role === "user";

  return (
    <View className={`w-full my-1 ${isUser ? "items-end pl-4.5" : "items-stretch"}`}>
      <View
        className={`px-3 py-2 w-full rounded-lg ${isUser ? "bg-user" : ""}`}
      >
        <Text className="text-muted text-xs font-semibold uppercase mb-1">
          {isUser ? "你" : "Pi"}
        </Text>
        {!isUser && reasoning ? <ReasoningSection text={reasoning} /> : null}
        {isUser ? (
          <>
            {images?.length ? (
              <View className="flex-row flex-wrap gap-1.5 mb-2">
                {images.map((uri) => (
                  <Image
                    key={uri}
                    source={{ uri }}
                    className="w-[92px] h-[92px] rounded"
                    accessibilityLabel="已附加图片"
                  />
                ))}
              </View>
            ) : null}
            {body ? (
              <Text selectable className="text-text text-base leading-6">
                {body}
              </Text>
            ) : null}
          </>
        ) : body ? (
          <Markdown value={body} />
        ) : (
          <Text className="text-muted text-base leading-6">思考中…</Text>
        )}
      </View>
      {!isUser && body && (
        <View className="flex-row gap-3 px-1 pt-0.5">
          <CopyButton text={body} />
        </View>
      )}
    </View>
  );
});
