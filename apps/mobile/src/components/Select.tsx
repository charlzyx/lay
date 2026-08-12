import { ChevronDown } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { radii, useColors } from "../theme";

export type SelectOption = { label: string; value: string };

export function Select({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);

  return (
    <View>
      <Pressable
        style={[
          styles.selectTrigger,
          { borderColor: c.border, backgroundColor: c.surface },
          disabled && styles.disabled,
        ]}
        onPress={() => {
          if (!disabled) setOpen((v) => !v);
        }}
        accessibilityLabel={label}
        accessibilityState={{ disabled, expanded: open }}
      >
        <View style={styles.selectCopy}>
          <Text style={[styles.selectLabel, { color: c.muted }]}>{label}</Text>
          <Text
            style={[styles.selectText, { color: selected ? c.text : c.muted }]}
            numberOfLines={1}
          >
            {selected?.label || `选择${label}`}
          </Text>
        </View>
        <ChevronDown
          color={c.muted}
          size={18}
          style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}
        />
      </Pressable>
      {open && (
        <View style={[styles.tagPanel, { borderColor: c.border, backgroundColor: c.surface }]}>
          <View style={styles.tagWrap}>
            {options.length === 0 ? (
              <Text style={[styles.emptyOption, { color: c.muted }]}>暂无可选项</Text>
            ) : (
              options.map((option) => (
                <Pressable
                  key={option.value}
                  style={[
                    styles.tag,
                    {
                      borderColor: option.value === value ? c.accent : c.border,
                      backgroundColor: option.value === value ? c.selected : c.surface,
                    },
                  ]}
                  onPress={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                  accessibilityState={{ selected: option.value === value }}
                >
                  <Text
                    style={{
                      color: option.value === value ? c.accent : c.text,
                      fontSize: 13,
                      fontWeight: "600",
                    }}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              ))
            )}
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  selectTrigger: {
    minHeight: 52,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.input,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  selectCopy: { flex: 1, gap: 2 },
  selectLabel: { fontSize: 11, fontWeight: "600" },
  selectText: { fontSize: 14, fontWeight: "600" },
  tagWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tag: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.input,
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  tagPanel: {
    borderWidth: StyleSheet.hairlineWidth,
    borderTopWidth: 0,
    borderRadius: radii.input,
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
    padding: 12,
  },
  emptyOption: { padding: 14 },
  disabled: { opacity: 0.55 },
});
