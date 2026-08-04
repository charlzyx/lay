import { LinearGradient } from "expo-linear-gradient";
import { Eye, EyeOff } from "lucide-react-native";
import { useEffect, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export function Login({
  locked,
  relayUrl,
  username,
  password,
  notice,
  onRelayChange,
  onUsernameChange,
  onPasswordChange,
  onLogin,
  onUnlock,
}: {
  locked: boolean;
  relayUrl: string;
  username: string;
  password: string;
  notice: string;
  onRelayChange: (v: string) => void;
  onUsernameChange: (v: string) => void;
  onPasswordChange: (v: string) => void;
  onLogin: () => void;
  onUnlock: () => void;
}) {
  const [fallback, setFallback] = useState(!locked);
  const [showPassword, setShowPassword] = useState(false);
  const insets = useSafeAreaInsets();

  useEffect(() => setFallback(!locked), [locked]);

  return (
    <View className="flex-1 bg-[#f8f7fd]">
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
          <LinearGradient
            colors={["#211b80", "#5630dc", "#9a72ee"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{ paddingTop: insets.top + 20, height: 240, paddingHorizontal: 30, paddingBottom: 28, justifyContent: "space-between" }}
          >
            <Text className="text-white text-xl font-bold">Lay</Text>
            <Text className="text-white text-3xl font-extrabold leading-10 -tracking-[0.8px]">
              你的 Agent，随时继续。
            </Text>
          </LinearGradient>

          <View className="flex-1 min-h-[500px] -mt-5 rounded-t-3xl bg-surface px-6 pt-5 pb-6 gap-2">
            <Text className="text-text text-2xl font-extrabold -tracking-[0.5px]">欢迎回来</Text>
            <Text className="text-muted text-sm mb-1">登录以继续管理你的工作空间。</Text>

            {locked && !fallback ? (
              <>
                <Text className="text-muted text-sm text-center">
                  使用系统指纹或设备凭据登录。
                </Text>
                <View className="mt-1 rounded-3xl overflow-hidden">
                  <Pressable onPress={onUnlock}>
                    <LinearGradient
                      colors={["#5524e8", "#3a08d1"]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      className="min-h-[46px] items-center justify-center rounded-3xl"
                    >
                      <Text className="text-white font-bold">验证指纹继续登录</Text>
                    </LinearGradient>
                  </Pressable>
                </View>
                <Pressable
                  className="self-center py-1 px-2.5"
                  onPress={() => setFallback(true)}
                >
                  <Text className="text-accent text-sm font-bold">改用账号密码</Text>
                </Pressable>
              </>
            ) : (
              <>
                <Text className="text-muted text-xs font-semibold mt-1">账号</Text>
                <TextInput
                  className="min-h-[46px] border border-[0.5px] border-border rounded-lg px-3.5 text-sm text-text bg-white"
                  value={username}
                  onChangeText={onUsernameChange}
                  autoCapitalize="none"
                  placeholder="用户名"
                  placeholderTextColor="#aaa4c1"
                />
                <Text className="text-muted text-xs font-semibold mt-1">密码</Text>
                <View className="min-h-[46px] border border-[0.5px] border-border rounded-lg flex-row items-center bg-white">
                  <TextInput
                    className="flex-1 min-h-[46px] px-3.5 text-sm text-text"
                    value={password}
                    onChangeText={onPasswordChange}
                    secureTextEntry={!showPassword}
                    placeholder="密码"
                    placeholderTextColor="#aaa4c1"
                    returnKeyType="go"
                    onSubmitEditing={onLogin}
                  />
                  <Pressable
                    className="w-10 h-10 items-center justify-center"
                    onPress={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? (
                      <EyeOff color="#aaa4c1" size={20} />
                    ) : (
                      <Eye color="#aaa4c1" size={20} />
                    )}
                  </Pressable>
                </View>
                <View className="mt-1 rounded-3xl overflow-hidden">
                  <Pressable onPress={onLogin}>
                    <LinearGradient
                      colors={["#5524e8", "#3a08d1"]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      className="min-h-[46px] items-center justify-center rounded-3xl"
                    >
                      <Text className="text-white font-bold">登录 Lay</Text>
                    </LinearGradient>
                  </Pressable>
                </View>
              </>
            )}

            {notice ? (
              <Text className="text-error text-sm text-center">{notice}</Text>
            ) : null}

            <Text className="text-muted text-xs font-semibold mt-1">Relay</Text>
            <TextInput
              className="min-h-[46px] border border-[0.5px] border-border rounded-lg px-3.5 text-sm text-text bg-white"
              value={relayUrl}
              onChangeText={onRelayChange}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="https://relay.example.com"
              placeholderTextColor="#aaa4c1"
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
