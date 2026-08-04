import { ArrowLeft, ImagePlus, X } from "lucide-react-native";
import { FlatList, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { ChatMessage, PromptImage } from "../domain/types";
import { useColors } from "../theme";
import { Empty } from "./Empty";
import { MessageBubble } from "./MessageBubble";

export function Chat({
  connected, streaming, directory, notice, messages, input, images, listRef,
  onBack, onInputChange, onPickImage, onRemoveImage, onSend, onStop,
}: {
  connected: boolean; streaming: boolean; directory: string; notice: string;
  messages: ChatMessage[]; input: string; images: PromptImage[];
  listRef: React.RefObject<FlatList<ChatMessage> | null>;
  onBack: () => void; onInputChange: (v: string) => void; onPickImage: () => void;
  onRemoveImage: (uri: string) => void; onSend: () => void; onStop: () => void;
}) {
  const c = useColors();

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <View style={[styles.header, { borderBottomColor: c.border }]}>
        <Pressable style={styles.iconBtn} onPress={onBack}>
          <ArrowLeft color={c.text} size={21} />
        </Pressable>
        <Text style={[styles.headerDir, { color: c.muted }]} numberOfLines={1}>{directory || "会话"}</Text>
      </View>

      <FlatList ref={listRef} style={styles.list} contentContainerStyle={styles.messages}
        data={messages} keyExtractor={(item) => item.id}
        renderItem={({ item }) => <MessageBubble message={item} />}
        ListEmptyComponent={<Empty text={connected ? "输入一条消息开始对话。" : "设备已断开。"} />}
      />

      {notice ? <Text style={[styles.notice, { color: c.error }]}>{notice}</Text> : null}

      <View style={[styles.composer, { borderTopColor: c.border, backgroundColor: c.background }]}>
        {images.length > 0 && (
          <ScrollView horizontal contentContainerStyle={styles.attachments}>
            {images.map((image) => (
              <View key={image.uri}>
                <Image source={{ uri: image.uri }} style={styles.thumb} />
                <Pressable style={[styles.remove, { backgroundColor: c.text }]} onPress={() => onRemoveImage(image.uri)}>
                  <X color={c.background} size={13} />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        )}
        <View style={[styles.inputBox, { backgroundColor: c.surface, borderColor: c.border }]}>
          <TextInput style={[styles.input, { color: c.text }]}
            value={input} onChangeText={onInputChange} placeholder="Ask anything…"
            placeholderTextColor={c.muted} editable={connected && !streaming}
            multiline textAlignVertical="top" returnKeyType="send" onSubmitEditing={onSend}
          />
          <View style={styles.actions}>
            <Pressable style={styles.iconBtn} onPress={onPickImage} disabled={!connected || streaming}>
              <ImagePlus color={c.accent} size={20} />
            </Pressable>
            <Pressable style={[styles.sendBtn, { backgroundColor: streaming ? c.error : c.accent }]}
              onPress={streaming ? onStop : onSend}>
              <Text style={styles.sendText}>{streaming ? "停止" : "发送"}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { minHeight: 58, paddingHorizontal: 10, flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth },
  headerDir: { fontSize: 13, flex: 1 },
  iconBtn: { width: 42, height: 42, alignItems: "center", justifyContent: "center" },
  list: { flex: 1 },
  messages: { flexGrow: 1, paddingHorizontal: 14, paddingVertical: 18, gap: 8 },
  notice: { paddingHorizontal: 18, paddingVertical: 8, fontSize: 13 },
  composer: { paddingHorizontal: 14, paddingTop: 8, paddingBottom: 12, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  attachments: { gap: 8 },
  thumb: { width: 58, height: 58, borderRadius: 4 },
  remove: { position: "absolute", top: -5, right: -5, width: 19, height: 19, borderRadius: 4, alignItems: "center", justifyContent: "center" },
  inputBox: { minHeight: 104, borderTopWidth: StyleSheet.hairlineWidth, padding: 8 },
  input: { minHeight: 58, maxHeight: 130, fontSize: 16, lineHeight: 23, paddingHorizontal: 4, paddingTop: 8 },
  actions: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  sendBtn: { minHeight: 42, borderRadius: 4, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  sendText: { color: "#fff", fontWeight: "700" },
});
