import * as Clipboard from "expo-clipboard";
import { LinearGradient } from "expo-linear-gradient";
import { lockAsync as lockOrientation, OrientationLock } from "expo-screen-orientation";
import { Copy, FlipHorizontal2, Maximize2, RotateCcw, Wand2, X } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { alpha, useColors } from "../theme";

const CODE_MAX_HEIGHT = 220;
const DEFAULT_PREVIEW_HEIGHT = 320;
const MAX_AUTO_HEIGHT = 1000;

function isDarkBackground(hex: string): boolean {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return false;
  const r = parseInt(m[1].slice(0, 2), 16);
  const g = parseInt(m[1].slice(2, 4), 16);
  const b = parseInt(m[1].slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 < 128;
}

function wrapHtml(code: string): string {
  const inject = `<script>
  window.onerror = function (msg) { window.ReactNativeWebView.postMessage('error:' + msg); return false; };
  function reportSize() {
    var h = document.body ? document.body.scrollHeight : 0;
    window.ReactNativeWebView.postMessage('height:' + h);
  }
  window.addEventListener('load', function () {
    reportSize();
    window.ReactNativeWebView.postMessage('ok');
  });
  setTimeout(reportSize, 100);
  setTimeout(reportSize, 400);
<\/script>`;
  if (/<\/body>/i.test(code)) return code.replace(/<\/body>/i, `${inject}</body>`);
  if (/<\/html>/i.test(code)) return code.replace(/<\/html>/i, `${inject}</html>`);
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /></head>
<body>${code}${inject}</body>
</html>`;
}

export function HtmlPreviewCard({
  text,
  remotePath,
  onFetchRemote,
  height,
}: {
  text: string;
  remotePath?: string;
  onFetchRemote?: (path: string) => Promise<string>;
  height?: number;
}) {
  const c = useColors();
  const previewHeight = height ?? DEFAULT_PREVIEW_HEIGHT;
  const insets = useSafeAreaInsets();
  const [autoHeight, setAutoHeight] = useState<number | null>(null);
  const [view, setView] = useState<"source" | "preview">("preview");
  const [displayText, setDisplayText] = useState(text);
  const [status, setStatus] = useState<"idle" | "loading" | "ok" | "error">(
    remotePath ? "loading" : "idle",
  );
  const [error, setError] = useState("");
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

  useEffect(() => {
    if (!remotePath || !onFetchRemote) return;
    let cancelled = false;
    setStatus("loading");
    setError("");
    onFetchRemote(remotePath)
      .then((content) => {
        if (cancelled) return;
        setDisplayText(content);
        setStatus("ok");
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setStatus("error");
        setError(e instanceof Error ? e.message : "远程文件读取失败");
      });
    return () => {
      cancelled = true;
    };
  }, [remotePath, onFetchRemote]);

  const previewHtml = useMemo(() => wrapHtml(displayText), [displayText]);

  const copy = useCallback(() => {
    Clipboard.setStringAsync(displayText);
  }, [displayText]);

  const startPreview = useCallback(() => {
    setView("preview");
    setStatus((current) => (current === "error" ? "loading" : current));
    setError("");
  }, []);

  const handleMessage = useCallback((event: WebViewMessageEvent) => {
    const data = event.nativeEvent.data;
    if (data.startsWith("height:")) {
      const n = Number(data.slice(7));
      if (Number.isFinite(n) && n > 0) {
        setAutoHeight(Math.min(Math.max(n, 80), MAX_AUTO_HEIGHT));
      }
      return;
    }
    if (data.startsWith("error:")) {
      setStatus("error");
      setError(data.slice(6));
    }
  }, []);

  const handleLoadEnd = useCallback(() => {
    setStatus((current) => (current === "loading" ? "ok" : current));
  }, []);

  const handleWebViewError = useCallback(() => {
    setStatus("error");
    setError("预览页面加载失败");
  }, []);

  const actionBtn = (
    content: React.ReactNode,
    onPress: () => void,
    label: string,
  ) => (
    <Pressable
      onPress={onPress}
      hitSlop={5}
      style={styles.actionBtn}
      accessibilityLabel={label}
    >
      {content}
    </Pressable>
  );

  return (
    <View style={styles.wrap}>
      {view === "source" ? (
        <View style={styles.codeWrap}>
          <Text style={[styles.code, { color: c.text }]}>{displayText}</Text>
        </View>
      ) : status === "error" ? (
        <View style={[styles.errorBox, { backgroundColor: c.warningBackground }]}>
          <Text style={[styles.errorText, { color: c.error }]} numberOfLines={2}>
            预览失败：{error}
          </Text>
          <Pressable onPress={startPreview} hitSlop={6} style={styles.retryRow}>
            <RotateCcw color={c.accent} size={13} />
            <Text style={[styles.retryText, { color: c.accent }]}>重试</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.previewBody}>
          {status === "loading" && (
            <View pointerEvents="none" style={[styles.loadingOverlay, { height: autoHeight ?? previewHeight }]}>
              <ActivityIndicator color={c.accent} />
            </View>
          )}
          <WebView
            source={{ html: previewHtml }}
            originWhitelist={["*"]}
            javaScriptEnabled
            domStorageEnabled
            style={[styles.webview, { height: autoHeight ?? previewHeight }]}
            onMessage={handleMessage}
            onLoadEnd={handleLoadEnd}
            onError={handleWebViewError}
            onHttpError={handleWebViewError}
          />
        </View>
      )}

      <View style={styles.actions}>
        {view === "preview" ? (
          <>
            {status !== "error" &&
              actionBtn(<Maximize2 color={c.muted} size={16} strokeWidth={2} />, () => setFullscreen(true), "放大查看")}
            {actionBtn(<Wand2 color={c.accent} size={16} strokeWidth={2} />, () => setView("source"), "查看源码")}
          </>
        ) : (
          <>
            {actionBtn(<Copy color={c.muted} size={15} strokeWidth={2} />, copy, "复制")}
            {actionBtn(<Wand2 color={c.accent} size={16} strokeWidth={2} />, startPreview, "渲染预览")}
          </>
        )}
      </View>

      <Modal
        visible={fullscreen}
        transparent
        animationType="fade"
        onRequestClose={() => setFullscreen(false)}
      >
        <View style={[styles.overlay, { backgroundColor: c.background }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setFullscreen(false)} />
          <View style={[styles.fullscreenBody, { paddingTop: insets.top + 8 }]}>
            <WebView
              source={{ html: previewHtml }}
              originWhitelist={["*"]}
              javaScriptEnabled
              domStorageEnabled
              style={styles.fullscreenWebview}
              onMessage={handleMessage}
            />
          </View>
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
              accessibilityLabel="关闭 HTML 预览"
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
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginVertical: 6, position: "relative" },
  actions: {
    position: "absolute",
    top: 4,
    right: 4,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  actionBtn: {
    width: 30,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
  },
  codeWrap: {
    maxHeight: CODE_MAX_HEIGHT,
    overflow: "hidden",
    paddingVertical: 6,
    paddingRight: 64,
  },
  code: { fontFamily: "monospace", fontSize: 13, lineHeight: 20 },
  errorBox: {
    borderRadius: 10,
    padding: 12,
    gap: 8,
    alignItems: "center",
  },
  errorText: { fontSize: 13, textAlign: "center" },
  retryRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  retryText: { fontSize: 13, fontWeight: "700" },
  previewBody: { position: "relative", borderRadius: 8, overflow: "hidden" },
  loadingOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 2,
  },
  webview: { backgroundColor: "#ffffff", borderRadius: 8 },
  overlay: { flex: 1 },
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
  fullscreenBody: { flex: 1, paddingTop: 8 },
  fullscreenWebview: { flex: 1, backgroundColor: "#ffffff" },
});
