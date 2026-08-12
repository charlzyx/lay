import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Modal, PanResponder, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColors } from "../theme";

const CLOSE_DISTANCE = 96;
const CLOSE_VELOCITY = 1.2;
const SPRING = { damping: 32, stiffness: 300, mass: 0.9 };
type BottomSheetProps = {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  scrollEnabled?: boolean;
};

export function BottomSheet({ visible, title, onClose, children, footer, scrollEnabled = true }: BottomSheetProps) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [mounted, setMounted] = useState(visible);
  const progress = useSharedValue(visible ? 1 : 0);
  const dragY = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      dragY.value = 0;
      progress.value = withSpring(1, SPRING);
      return;
    }

    progress.value = withTiming(0, { duration: 180 }, (finished) => {
      if (finished) runOnJS(setMounted)(false);
    });
  }, [dragY, progress, visible]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 1], [0, 1]),
  }));
  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: interpolate(progress.value, [0, 1], [420, 0]) + dragY.value }],
  }));

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          gesture.dy > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderMove: (_, gesture) => {
          dragY.value = Math.max(0, gesture.dy);
        },
        onPanResponderRelease: (_, gesture) => {
          if (gesture.dy > CLOSE_DISTANCE || gesture.vy > CLOSE_VELOCITY) {
            dragY.value = withSpring(0, SPRING);
            onClose();
            return;
          }
          dragY.value = withSpring(0, SPRING);
        },
        onPanResponderTerminate: () => {
          dragY.value = withSpring(0, SPRING);
        },
      }),
    [dragY, onClose],
  );

  if (!mounted) return null;

  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <GestureHandlerRootView style={styles.modal}>
        <View style={styles.modal}>
          <Animated.View style={[styles.backdrop, backdropStyle]}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="关闭底部抽屉"
            />
          </Animated.View>
          <Animated.View
            style={[
              styles.sheet,
              { backgroundColor: c.surface, paddingBottom: Math.max(insets.bottom, 16) },
              sheetStyle,
            ]}
            accessibilityViewIsModal
          >
            <View {...panResponder.panHandlers} style={styles.handleArea}>
              <View style={[styles.handle, { backgroundColor: c.border }]} />
            </View>
            <View style={styles.header}>
              <Text style={[styles.title, { color: c.text }]}>{title}</Text>
              <Pressable
                onPress={onClose}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="关闭"
              >
                <Text style={[styles.close, { color: c.accent }]}>关闭</Text>
              </Pressable>
            </View>
            <ScrollView
              style={styles.scroll}
              bounces={false}
              nestedScrollEnabled
              scrollEnabled={scrollEnabled}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {children}
            </ScrollView>
            {footer ? <View style={styles.footer}>{footer}</View> : null}
          </Animated.View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modal: { flex: 1, justifyContent: "flex-end" },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(12, 9, 24, 0.48)" },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    minHeight: "65%",
    maxHeight: "85%",
    overflow: "hidden",
  },
  scroll: { flex: 1 },
  footer: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 4 },
  handleArea: { alignItems: "center", paddingTop: 10, paddingBottom: 8 },
  handle: { width: 38, height: 4, borderRadius: 999 },
  header: {
    minHeight: 46,
    paddingHorizontal: 20,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  title: { fontSize: 17, fontWeight: "800" },
  close: { fontSize: 14, fontWeight: "700" },
});
