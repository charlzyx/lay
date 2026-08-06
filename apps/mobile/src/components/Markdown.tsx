import * as Clipboard from "expo-clipboard";
import { Copy } from "lucide-react-native";
import { useCallback, useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import MarkdownBase, { Renderer, type MarkedStyles } from "react-native-marked";
import { useColors } from "../theme";
import { HtmlPreviewCard } from "./HtmlPreviewCard";
import { MarkdownTable } from "./MarkdownTable";
import { MermaidCodeBlock } from "./MermaidCodeBlock";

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
      const remoteMatch = /^html@(\S+)$/.exec(language || "");
      if (language === "html" || remoteMatch) {
        return (
          <HtmlPreviewCard
            text={text}
            remotePath={remoteMatch?.[1]}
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
