import { ChevronDown, Trash2 } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { addRelayHistory, clearRelayHistory, loadRelayHistory } from "../relay-history";
import { radii, useColors } from "../theme";

export function RelayField({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  const c = useColors();
  const [history, setHistory] = useState<string[]>(() => loadRelayHistory());
  const [open, setOpen] = useState(false);

  const commit = (url: string) => {
    if (url.trim()) setHistory(addRelayHistory(url));
  };

  const pick = (url: string) => {
    onChange(url);
    setHistory(addRelayHistory(url));
    setOpen(false);
  };

  return (
    <View>
      <View style={[styles.field, { borderColor: c.border }]}>
        <TextInput
          style={[styles.input, { color: c.text }]}
          value={value}
          onChangeText={onChange}
          onSubmitEditing={(e) => commit(e.nativeEvent.text)}
          onEndEditing={(e) => commit(e.nativeEvent.text)}
          placeholder={placeholder ?? "Relay 地址"}
          placeholderTextColor={c.muted}
          autoCapitalize="none"
          autoCorrect={false}
        />
        {history.length > 0 && (
          <Pressable
            onPress={() => setOpen((v) => !v)}
            hitSlop={6}
            style={styles.arrow}
            accessibilityLabel="Relay 历史"
            accessibilityState={{ expanded: open }}
          >
            <ChevronDown
              color={c.muted}
              size={18}
              style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}
            />
          </Pressable>
        )}
      </View>
      {open && history.length > 0 && (
        <View style={[styles.panel, { borderColor: c.border, backgroundColor: c.surface }]}>
          {history.map((url) => (
            <Pressable
              key={url}
              onPress={() => pick(url)}
              style={[styles.item, url === value && { backgroundColor: c.selected }]}
              accessibilityState={{ selected: url === value }}
            >
              <Text
                style={[styles.itemText, { color: url === value ? c.accent : c.text }]}
                numberOfLines={1}
              >
                {url}
              </Text>
            </Pressable>
          ))}
          <Pressable
            style={styles.clearRow}
            onPress={() => {
              clearRelayHistory();
              setHistory([]);
              setOpen(false);
            }}
            accessibilityLabel="清空 Relay 历史"
          >
            <Trash2 color={c.muted} size={14} />
            <Text style={[styles.clearText, { color: c.muted }]}>清空历史</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    minHeight: 46,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.input,
    flexDirection: "row",
    alignItems: "center",
  },
  input: {
    flex: 1,
    minHeight: 46,
    paddingHorizontal: 14,
    fontSize: 14,
  },
  arrow: {
    width: 42,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },
  panel: {
    borderWidth: StyleSheet.hairlineWidth,
    borderTopWidth: 0,
    borderBottomLeftRadius: radii.input,
    borderBottomRightRadius: radii.input,
    overflow: "hidden",
  },
  item: {
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  itemText: { fontSize: 14, fontWeight: "600" },
  clearRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(127,127,127,0.25)",
  },
  clearText: { fontSize: 13, fontWeight: "700" },
});
