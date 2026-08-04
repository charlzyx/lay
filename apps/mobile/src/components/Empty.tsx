import { StyleSheet, Text, View } from "react-native";
import { useColors } from "../theme";

export function Empty({ text }: { text: string }) {
  const c = useColors();
  return (
    <View style={styles.wrap}>
      <Text style={[styles.text, { color: c.muted }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingVertical: 48, alignItems: "center" },
  text: { fontSize: 14, lineHeight: 21, textAlign: "center" },
});
