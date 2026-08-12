import { useEffect } from "react";
import { StyleSheet, Text, View, type ViewStyle } from "react-native";
import Animated, {
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useColors } from "../theme";

function LoadingDot({ delay }: { delay: number }) {
  const c = useColors();
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withDelay(
      delay,
      withRepeat(
        withSequence(withTiming(1, { duration: 320 }), withTiming(0, { duration: 420 })),
        -1,
        false,
      ),
    );
    return () => cancelAnimation(progress);
  }, [delay, progress]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 1], [0.28, 1]),
    transform: [{ scale: interpolate(progress.value, [0, 1], [0.75, 1]) }],
  }));

  return <Animated.View style={[styles.dot, { backgroundColor: c.accent }, animatedStyle]} />;
}

export function LoadingDots({ label, style }: { label: string; style?: ViewStyle }) {
  const c = useColors();
  return (
    <View style={[styles.wrap, style]} accessibilityRole="progressbar" accessibilityLabel={label}>
      <View style={styles.dots}>
        <LoadingDot delay={0} />
        <LoadingDot delay={140} />
        <LoadingDot delay={280} />
      </View>
      <Text style={[styles.label, { color: c.muted }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: "center", gap: 10 },
  dots: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  label: { fontSize: 13, fontWeight: "600" },
});
