import { LinearGradient } from "expo-linear-gradient";
import { lockAsync as lockOrientation, OrientationLock } from "expo-screen-orientation";
import { FlipHorizontal2, Maximize2, X } from "lucide-react-native";
import { type ReactNode, useEffect, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ViewStyle,
} from "react-native";
import { Cell, Table, TableWrapper } from "react-native-reanimated-table";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { alpha, useColors } from "../theme";

const FONT_SIZE = 15;
const CELL_PADDING = 8;
const BORDER = 1;
const MIN_COL_WIDTH = 48;
const MAX_SCALE = 1.6;
// 消息列表水平边距 14*2 + 消息气泡内边距 12*2
const H_PADDING = 52;

function isDarkBackground(hex: string): boolean {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return false;
  const r = parseInt(m[1].slice(0, 2), 16);
  const g = parseInt(m[1].slice(2, 4), 16);
  const b = parseInt(m[1].slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 < 128;
}

function extractText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  const props = (node as { props?: { children?: ReactNode } })?.props;
  return extractText(props?.children ?? "");
}

function estimateWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    if (char === "\n") continue;
    const code = char.codePointAt(0)!;
    // CJK 全角字符按字号计宽，拉丁/数字/符号按 0.58 倍
    width += code >= 0x2e80 ? FONT_SIZE : FONT_SIZE * 0.58;
  }
  return width;
}

function columnWidths(header: ReactNode[][], rows: ReactNode[][][]): number[] {
  const cols = header.length;
  const widths = Array(cols).fill(0);
  const consider = (cells: ReactNode[]) =>
    cells.forEach((cell, index) => {
      if (index >= cols) return;
      const w = estimateWidth(extractText(cell)) + CELL_PADDING * 2 + BORDER;
      if (w > widths[index]) widths[index] = w;
    });
  consider(header);
  for (const row of rows) consider(row);
  return widths;
}

function TableContent({
  header,
  rows,
  widths,
  rowStyle,
  cellStyle,
  headerStyle,
}: {
  header: ReactNode[][];
  rows: ReactNode[][][];
  widths: number[];
  rowStyle?: ViewStyle;
  cellStyle?: ViewStyle;
  headerStyle: {
    color: string;
    fontWeight: "700" | "600";
  };
}) {
  const c = useColors();
  const cell = (content: ReactNode, index: number, isHeader: boolean) => (
    <Cell
      width={widths[index]}
      key={`${isHeader ? "h" : "r"}-${index}`}
      data={
        <View pointerEvents="none" style={cellStyle}>
          <Text
            style={
              isHeader
                ? { color: headerStyle.color, fontWeight: headerStyle.fontWeight, fontSize: FONT_SIZE }
                : { color: headerStyle.color, fontSize: FONT_SIZE }
            }
          >
            {content}
          </Text>
        </View>
      }
    />
  );

  return (
    <Table style={styles.tableShell}>
      <TableWrapper style={[rowStyle, { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border }]}>
        {header.map((col, index) => cell(col, index, true))}
      </TableWrapper>
      {rows.map((row, rowIndex) => (
        <TableWrapper key={`row-${rowIndex}`} style={rowStyle}>
          {row.map((col, colIndex) => cell(col, colIndex, false))}
        </TableWrapper>
      ))}
    </Table>
  );
}

export function MarkdownTable({
  header,
  rows,
  rowStyle,
  cellStyle,
}: {
  header: ReactNode[][];
  rows: ReactNode[][][];
  rowStyle?: ViewStyle;
  cellStyle?: ViewStyle;
}) {
  const c = useColors();
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [fullscreen, setFullscreen] = useState(false);

  // 全屏时允许旋转，关闭后恢复竖屏
  useEffect(() => {
    if (!fullscreen) return;
    lockOrientation(OrientationLock.ALL).catch(() => {});
    return () => {
      lockOrientation(OrientationLock.PORTRAIT_UP).catch(() => {});
    };
  }, [fullscreen]);

  const [landscape, setLandscape] = useState(false);
  const toggleOrientation = () => {
    if (landscape) {
      lockOrientation(OrientationLock.PORTRAIT_UP).catch(() => {});
    } else {
      lockOrientation(OrientationLock.LANDSCAPE_RIGHT).catch(() => {});
    }
    setLandscape((v) => !v);
  };

  const widths = columnWidths(header, rows);
  const total = widths.reduce((sum, w) => sum + w, 0);
  const available = windowWidth - H_PADDING;

  const headerStyle = {
    color: c.text,
    fontWeight: "700" as const,
  };

  const openFullscreen = () => setFullscreen(true);

  const fullscreenButton = (
    <Pressable
      style={styles.fullscreenBtnWrap}
      onPress={openFullscreen}
      hitSlop={8}
      accessibilityLabel="全屏查看表格"
    >
      <Maximize2 color={c.muted} size={17} strokeWidth={2.1} />
    </Pressable>
  );

  // 三种模式统一：表格内容 + 右上角全屏按钮，全屏 Modal 共享
  let tableBody;
  if (total <= available) {
    const scale = Math.min(available / total, MAX_SCALE);
    const fitted = widths.map((w) => Math.floor(w * scale));
    tableBody = (
      <Pressable style={styles.wrap} onPress={openFullscreen}>
        <TableContent
          header={header}
          rows={rows}
          widths={fitted}
          rowStyle={rowStyle}
          cellStyle={cellStyle}
          headerStyle={headerStyle}
        />
        {fullscreenButton}
      </Pressable>
    );
  } else {
    const scale = available / total;
    const compressible = widths.every((w) => w * scale >= MIN_COL_WIDTH);
    if (compressible) {
      const fitted = widths.map((w) => Math.floor(w * scale));
      tableBody = (
        <Pressable style={styles.wrap} onPress={openFullscreen}>
          <TableContent
            header={header}
            rows={rows}
            widths={fitted}
            rowStyle={rowStyle}
            cellStyle={cellStyle}
            headerStyle={headerStyle}
          />
          {fullscreenButton}
        </Pressable>
      );
    } else {
      tableBody = (
        <View style={styles.scrollCard}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <TableContent
              header={header}
              rows={rows}
              widths={widths}
              rowStyle={rowStyle}
              cellStyle={cellStyle}
              headerStyle={headerStyle}
            />
          </ScrollView>
          {fullscreenButton}
          <View pointerEvents="none" style={styles.fade}>
            <LinearGradient
              colors={[c.background + "00", c.background]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.fadeGradient}
            />
            <Text style={[styles.swipeHint, { color: c.accent }]}>左右滑动 · 点 ⤢ 全屏</Text>
          </View>
        </View>
      );
    }
  }

  return (
    <>
      {tableBody}
      <Modal
        visible={fullscreen}
        transparent
        animationType="fade"
        onRequestClose={() => setFullscreen(false)}
      >
        <View style={[styles.fullscreenOverlay, { backgroundColor: c.background }]}>
          <View style={[styles.fullscreenActions, { bottom: insets.bottom + 18 }]}>
            <Pressable
              style={styles.fullscreenRoundBtn}
              onPress={toggleOrientation}
              hitSlop={8}
              accessibilityLabel={landscape ? "切换竖屏" : "切换横屏"}
            >
              <LinearGradient
                colors={[c.accent, alpha(c.accent, 0.75)]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
              <FlipHorizontal2 color="#fff" size={20} strokeWidth={2.2} />
            </Pressable>
            <Pressable
              style={styles.fullscreenRoundBtn}
              onPress={() => setFullscreen(false)}
              hitSlop={8}
              accessibilityLabel="关闭表格全屏"
            >
              <LinearGradient
                colors={[c.accent, alpha(c.accent, 0.75)]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
              <X color="#fff" size={20} strokeWidth={2.4} />
            </Pressable>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator
            contentContainerStyle={[styles.fullscreenBody, { paddingTop: insets.top + 8 }]}
          >
            <TableContent
              header={header}
              rows={rows}
              widths={widths}
              rowStyle={rowStyle}
              cellStyle={cellStyle}
              headerStyle={headerStyle}
            />
          </ScrollView>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  wrap: { marginVertical: 6, position: "relative" },
  tableShell: { overflow: "hidden" },
  scrollCard: { marginVertical: 6, position: "relative" },
  fullscreenBtnWrap: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 3,
  },
  fullscreenBtn: {
    width: 30,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 7,
  },
  fade: {
    position: "absolute",
    right: 0,
    top: 0,
    bottom: 0,
    width: 92,
    alignItems: "flex-end",
    justifyContent: "flex-end",
  },
  fadeGradient: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    opacity: 0.82,
  },
  swipeHint: {
    fontSize: 11,
    fontWeight: "700",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    marginRight: 4,
    marginBottom: 4,
  },
  overlay: {
    flex: 1,
  },
  fullscreenOverlay: { flex: 1 },
  fullscreenActions: {
    position: "absolute",
    left: 18,
    right: 18,
    flexDirection: "row",
    justifyContent: "space-between",
    zIndex: 5,
  },
  fullscreenRoundBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    shadowColor: "#000",
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  fullscreenClose: {
    position: "absolute",
    right: 14,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    shadowColor: "#000",
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
    zIndex: 5,
  },
  fullscreenHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  fullscreenTitle: { fontSize: 15, fontWeight: "700" },
  fullscreenBody: { padding: 0 },
  fullscreenHint: {
    fontSize: 12,
    textAlign: "center",
    paddingVertical: 12,
  },
});
