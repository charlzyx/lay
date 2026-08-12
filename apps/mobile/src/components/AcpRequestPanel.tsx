import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import type { AcpClientRequest } from "../domain/types";
import { useColors } from "../theme";

type Field = { name: string; label: string; required: boolean; type: "string" | "boolean"; enumValues?: string[] }; 

export function AcpRequestPanel({ request, onRespond }: {
  request: AcpClientRequest;
  onRespond: (result: unknown) => void;
}) {
  const c = useColors();
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const options = Array.isArray(request.params.options)
    ? (request.params.options as Record<string, unknown>[])
    : [];
  const fields = useMemo<Field[]>(() => {
    const schema = request.params.requestedSchema as Record<string, unknown> | undefined;
    const properties = schema?.properties as Record<string, Record<string, unknown>> | undefined;
    const required = Array.isArray(schema?.required) ? schema.required.map(String) : [];
    return Object.entries(properties || {}).flatMap(([name, property]) => {
      const enumValues = Array.isArray(property.enum) ? property.enum.map(String) : undefined;
      const type = property.type === "boolean" ? "boolean" : property.type === "string" || enumValues ? "string" : null;
      return type ? [{ name, label: String(property.title ?? name), required: required.includes(name), type, enumValues }] : [];
    });
  }, [request.params]);
  useEffect(() => {
    setValues(Object.fromEntries(fields.filter((field) => field.type === "boolean").map((field) => [field.name, false])));
  }, [request.id, fields]);
  const missingRequired = fields.some((field) => field.required && values[field.name] === undefined || field.required && field.type === "string" && String(values[field.name] ?? "").trim() === "");
  const title = String(request.params.title ?? (request.method === "session/request_permission" ? "需要权限" : "Agent 提问"));

  return (
    <View style={[styles.panel, { backgroundColor: c.surface, borderColor: c.border }]}> 
      <Text style={[styles.title, { color: c.text }]}>{title}</Text>
      {typeof request.params.message === "string" ? (
        <Text style={[styles.message, { color: c.muted }]}>{request.params.message}</Text>
      ) : null}
      {request.method === "session/request_permission" ? (
        <View style={styles.actions}>
          {options.map((option) => (
            <Pressable
              key={String(option.optionId)}
              style={[styles.button, { backgroundColor: option.kind === "reject_once" ? c.background : c.accent }]}
              onPress={() => onRespond({ outcome: { outcome: "selected", optionId: option.optionId } })}
            >
              <Text style={{ color: option.kind === "reject_once" ? c.text : c.background, fontWeight: "700" }}>
                {String(option.name ?? option.optionId)}
              </Text>
            </Pressable>
          ))}
          <Pressable style={styles.link} onPress={() => onRespond({ outcome: { outcome: "cancelled" } })}>
            <Text style={{ color: c.muted }}>取消</Text>
          </Pressable>
        </View>
      ) : (
        <>
          {fields.map((field) => field.type === "boolean" ? (
            <View key={field.name} style={styles.booleanRow}>
              <Text style={{ color: c.text }}>{field.label}{field.required ? " *" : ""}</Text>
              <Switch value={values[field.name] === true} onValueChange={(value) => setValues((current) => ({ ...current, [field.name]: value }))} />
            </View>
          ) : field.enumValues ? (
            <View key={field.name} style={styles.enumWrap}>
              <Text style={{ color: c.muted }}>{field.label}{field.required ? " *" : ""}</Text>
              <View style={styles.actions}>{field.enumValues.map((value) => (
                <Pressable key={value} style={[styles.choice, { borderColor: values[field.name] === value ? c.accent : c.border }]} onPress={() => setValues((current) => ({ ...current, [field.name]: value }))}>
                  <Text style={{ color: values[field.name] === value ? c.accent : c.text }}>{value}</Text>
                </Pressable>
              ))}</View>
            </View>
          ) : (
            <TextInput
              key={field.name}
              value={String(values[field.name] ?? "")}
              onChangeText={(value) => setValues((current) => ({ ...current, [field.name]: value }))}
              placeholder={`${field.label}${field.required ? " *" : ""}`}
              placeholderTextColor={c.muted}
              style={[styles.input, { color: c.text, borderColor: c.border }]}
            />
          ))}
          <View style={styles.actions}>
            <Pressable disabled={missingRequired} style={[styles.button, { backgroundColor: missingRequired ? c.border : c.accent }]} onPress={() => onRespond({ action: "accept", content: values })}>
              <Text style={{ color: missingRequired ? c.muted : c.background, fontWeight: "700" }}>提交</Text>
            </Pressable>
            <Pressable style={styles.link} onPress={() => onRespond({ action: "cancel" })}>
              <Text style={{ color: c.muted }}>取消</Text>
            </Pressable>
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 10, gap: 8 },
  title: { fontSize: 13, fontWeight: "700" },
  message: { fontSize: 12, lineHeight: 17 },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13 },
  actions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  booleanRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  enumWrap: { gap: 6 },
  choice: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 7 },
  button: { minHeight: 34, justifyContent: "center", paddingHorizontal: 12, borderRadius: 6 },
  link: { minHeight: 34, justifyContent: "center", paddingHorizontal: 6 },
});
