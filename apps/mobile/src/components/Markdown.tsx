import * as Clipboard from "expo-clipboard";
import { Copy } from "lucide-react-native";
import { useCallback, useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import MarkdownBase, { Renderer, type MarkedStyles } from "react-native-marked";
import { useColors } from "../theme";
import { HtmlPreviewCard } from "./HtmlPreviewCard";
import { MarkdownTable } from "./MarkdownTable";
import { MermaidCodeBlock } from "./MermaidCodeBlock";

// 解析 ```html preview h=224 @/path 代码块信息串（兼容旧式 ```html@/path）。
// preview 关键字或 @path 触发预览；h=N 指定预览高度。
function parseHtmlFence(language?: string): {
  height?: number;
  remotePath?: string;
} | null {
  const info = (language ?? "").trim();
  if (!/^html(\s|@|$)/.test(info)) return null;
  const tokens = info
    .replace(/^html/, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const hasPreview = tokens.includes("preview");
  const pathTok = tokens.find((t) => t.startsWith("@"));
  if (!hasPreview && !pathTok) return null;
  const heightTok = tokens.find((t) => /^h=\d+$/.test(t));
  return {
    height: heightTok ? parseInt(heightTok.slice(2), 10) : undefined,
    remotePath: pathTok ? pathTok.slice(1) : undefined,
  };
}

function CodeBlock({ text, language }: { text: string; language?: string }) {
  const c = useColors();
  const copy = useCallback(() => {
    Clipboard.setStringAsync(text);
  }, [text]);
  return (
    <View style={styles.codeWrap}>
      <View style={styles.codeHeader}>
        <Text style={[styles.codeLang, { color: c.muted }]}>{language || "text"}</Text>
        <Pressable onPress={copy} hitSlop={8} style={styles.copyRow}>
          <Copy color={c.muted} size={14} strokeWidth={1.8} />
          <Text style={[styles.copyText, { color: c.muted }]}>复制</Text>
        </Pressable>
      </View>
      <Text style={[styles.codeBody, { color: c.text }]}>{text}</Text>
    </View>
  );
}

export function Markdown({
  value,
  onFetchRemote,
}: {
  value: string;
  onFetchRemote?: (path: string) => Promise<string>;
}) {
  const c = useColors();
  const markedStyles = useMemo<MarkedStyles>(
    () => ({
      text: { color: c.text, fontSize: 15, lineHeight: 23 },
      paragraph: { marginTop: 0, marginBottom: 10 },
      code: { backgroundColor: "transparent", marginVertical: 6 },
      codespan: {
        backgroundColor: "transparent",
        color: c.accent,
        fontSize: 13,
        fontFamily: "monospace",
      },
      h1: { color: c.text, fontSize: 22, fontWeight: "700", marginTop: 12, marginBottom: 7 },
      h2: { color: c.text, fontSize: 19, fontWeight: "700", marginTop: 12, marginBottom: 6 },
      h3: { color: c.text, fontSize: 17, fontWeight: "700", marginTop: 10, marginBottom: 4 },
      h4: { color: c.text, fontSize: 16, fontWeight: "600" },
      h5: { color: c.text, fontSize: 15, fontWeight: "600" },
      h6: { color: c.muted, fontSize: 14, fontWeight: "600" },
      link: { color: c.accent, textDecorationLine: "underline" },
      blockquote: {
        borderLeftWidth: 2,
        borderLeftColor: c.accent,
        paddingLeft: 10,
        marginVertical: 8,
      },
      list: { marginBottom: 8 },
      li: { color: c.text, fontSize: 15, lineHeight: 23 },
      strong: { fontWeight: "700" },
      em: { fontStyle: "italic" },
      strikethrough: { textDecorationLine: "line-through" },
    }),
    [c],
  );

  const renderer = useMemo(() => {
    const r = new Renderer();
    r.code = (text: string, language?: string) => {
      if (language === "mermaid") return <MermaidCodeBlock text={text} />;
      const parsed = parseHtmlFence(language);
      if (parsed) {
        return (
          <HtmlPreviewCard
            text={text}
            remotePath={parsed.remotePath}
            height={parsed.height}
            onFetchRemote={onFetchRemote}
          />
        );
      }
      return <CodeBlock text={text} language={language} />;
    };
    r.table = (header, rows, tableStyle, rowStyle, cellStyle) => (
      <MarkdownTable
        header={header}
        rows={rows}
        rowStyle={rowStyle}
        cellStyle={cellStyle}
      />
    );
    return r;
  }, []);

  return (
    <MarkdownBase
      value={value}
      styles={markedStyles}
      renderer={renderer}
      flatListProps={{ style: { backgroundColor: "transparent" } }}
      theme={{
        colors: {
          text: c.text,
          link: c.accent,
          code: "transparent",
          border: c.border,
          background: "transparent",
        },
      }}
    />
  );
}

const styles = StyleSheet.create({
  codeWrap: { marginVertical: 8 },
  codeHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingTop: 8,
  },
  codeLang: { fontSize: 11, fontWeight: "700", textTransform: "uppercase" },
  copyRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  copyText: { fontSize: 12, fontWeight: "600" },
  codeBody: {
    fontFamily: "monospace",
    fontSize: 13,
    lineHeight: 20,
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
});
