import * as Clipboard from "expo-clipboard";
import { Copy } from "lucide-react-native";
import { useCallback, useMemo } from "react";
import { Pressable, Text, useColorScheme, View } from "react-native";
import MarkdownBase, { Renderer, type MarkedStyles } from "react-native-marked";

const lightColors = {
  text: "#17132d",
  muted: "#736f8a",
  accent: "#5630dc",
  border: "rgba(63, 43, 143, 0.13)",
};

const darkColors = {
  text: "#f7f5ff",
  muted: "#aaa4c1",
  accent: "#a78bfa",
  border: "#383151",
};

function CodeBlock({ text, language }: { text: string; language?: string }) {
  const scheme = useColorScheme();
  const colors = scheme === "dark" ? darkColors : lightColors;

  const copy = useCallback(() => {
    Clipboard.setStringAsync(text);
  }, [text]);

  return (
    <View className="my-2">
      <View className="flex-row justify-between items-center px-2.5 pt-2">
        <Text className="text-xs font-bold uppercase" style={{ color: colors.muted }}>
          {language || "text"}
        </Text>
        <Pressable onPress={copy} hitSlop={8} className="flex-row items-center gap-1">
          <Copy color={colors.muted} size={14} strokeWidth={1.8} />
          <Text className="text-xs font-semibold" style={{ color: colors.muted }}>
            复制
          </Text>
        </Pressable>
      </View>
      <Text
        className="text-sm leading-5 px-2.5 py-2.5 font-mono"
        style={{ color: colors.text }}
      >
        {text}
      </Text>
    </View>
  );
}

export function Markdown({ value }: { value: string }) {
  const scheme = useColorScheme();
  const colors = scheme === "dark" ? darkColors : lightColors;

  const markedStyles = useMemo<MarkedStyles>(
    () => ({
      text: { color: colors.text, fontSize: 15, lineHeight: 23 },
      paragraph: { marginTop: 0, marginBottom: 10 },
      code: { backgroundColor: "transparent", marginVertical: 6 },
      codespan: {
        backgroundColor: "transparent",
        color: colors.accent,
        fontSize: 13,
        fontFamily: "monospace",
      },
      h1: { color: colors.text, fontSize: 22, fontWeight: "700", marginTop: 12, marginBottom: 7 },
      h2: { color: colors.text, fontSize: 19, fontWeight: "700", marginTop: 12, marginBottom: 6 },
      h3: { color: colors.text, fontSize: 17, fontWeight: "700", marginTop: 10, marginBottom: 4 },
      h4: { color: colors.text, fontSize: 16, fontWeight: "600" },
      h5: { color: colors.text, fontSize: 15, fontWeight: "600" },
      h6: { color: colors.muted, fontSize: 14, fontWeight: "600" },
      link: { color: colors.accent, textDecorationLine: "underline" },
      blockquote: {
        borderLeftWidth: 2,
        borderLeftColor: colors.accent,
        paddingLeft: 10,
        marginVertical: 8,
      },
      list: { marginBottom: 8 },
      li: { color: colors.text, fontSize: 15, lineHeight: 23 },
      strong: { fontWeight: "700" },
      em: { fontStyle: "italic" },
      strikethrough: { textDecorationLine: "line-through" },
    }),
    [colors],
  );

  const renderer = useMemo<Renderer>(() => {
    const next = new Renderer();
    next.code = (text: string, language?: string) => (
      <CodeBlock text={text} language={language} />
    );
    return next;
  }, []);

  return (
    <MarkdownBase
      value={value}
      styles={markedStyles}
      renderer={renderer}
      theme={{
        colors: {
          text: colors.text,
          link: colors.accent,
          code: colors.muted,
          border: colors.border,
          background: "transparent",
        },
      }}
    />
  );
}
