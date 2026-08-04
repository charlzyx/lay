import { ArrowLeft, ImagePlus, X } from "lucide-react-native";
import { FlatList, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { ChatMessage, PromptImage } from "../domain/types";
import { Empty } from "./Empty";
import { MessageBubble } from "./MessageBubble";

export function Chat({
  connected,
  streaming,
  directory,
  notice,
  messages,
  input,
  images,
  listRef,
  onBack,
  onInputChange,
  onPickImage,
  onRemoveImage,
  onSend,
  onStop,
}: {
  connected: boolean;
  streaming: boolean;
  directory: string;
  notice: string;
  messages: ChatMessage[];
  input: string;
  images: PromptImage[];
  listRef: React.RefObject<FlatList<ChatMessage> | null>;
  onBack: () => void;
  onInputChange: (v: string) => void;
  onPickImage: () => void;
  onRemoveImage: (uri: string) => void;
  onSend: () => void;
  onStop: () => void;
}) {
  return (
    <KeyboardAvoidingView
      className="flex-1"
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <View className="min-h-[58px] px-2.5 flex-row items-center border-b border-[0.5px] border-border">
        <Pressable className="w-10 h-10 items-center justify-center" onPress={onBack}>
          <ArrowLeft className="text-text" size={21} />
        </Pressable>
        <Text className="text-muted text-sm flex-1" numberOfLines={1}>
          {directory || "会话"}
        </Text>
      </View>

      <FlatList
        ref={listRef}
        className="flex-1"
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 14, paddingVertical: 18, gap: 8 }}
        data={messages}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <MessageBubble message={item} />}
        ListEmptyComponent={
          <Empty text={connected ? "输入一条消息开始对话。" : "设备已断开。"} />
        }
      />

      {notice ? (
        <Text className="text-error text-sm px-4.5 py-2">{notice}</Text>
      ) : null}

      <View className="px-3.5 pt-2 pb-3 gap-2 border-t border-[0.5px] border-border bg-background">
        {images.length > 0 && (
          <ScrollView horizontal contentContainerStyle={{ gap: 8 }}>
            {images.map((image) => (
              <View key={image.uri}>
                <Image source={{ uri: image.uri }} className="w-[58px] h-[58px] rounded" />
                <Pressable
                  className="absolute -top-1 -right-1 w-5 h-5 rounded bg-text items-center justify-center"
                  onPress={() => onRemoveImage(image.uri)}
                >
                  <X className="text-background" size={13} />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        )}

        <View className="min-h-[104px] border-t border-[0.5px] border-border bg-surface p-2">
          <TextInput
            className="min-h-[58px] max-h-[130px] text-base leading-6 px-1 pt-2 text-text"
            value={input}
            onChangeText={onInputChange}
            placeholder="Ask anything…"
            placeholderTextColor="#aaa4c1"
            editable={connected && !streaming}
            multiline
            textAlignVertical="top"
            returnKeyType="send"
            onSubmitEditing={onSend}
          />
          <View className="flex-row justify-between items-center">
            <Pressable
              className="w-10 h-10 items-center justify-center"
              onPress={onPickImage}
              disabled={!connected || streaming}
            >
              <ImagePlus className="text-accent" size={20} />
            </Pressable>
            <Pressable
              className={`min-h-[42px] px-3 rounded items-center justify-center ${
                streaming ? "bg-error" : "bg-accent"
              }`}
              onPress={streaming ? onStop : onSend}
            >
              <Text className="text-white font-bold">{streaming ? "停止" : "发送"}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}
