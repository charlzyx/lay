import { LinearGradient } from "expo-linear-gradient";
import { Eye, EyeOff } from "lucide-react-native";
import { useEffect, useState } from "react";
import { radii } from "../theme";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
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
    <View style={styles.root}>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />
      <KeyboardAvoidingView
        style={styles.content}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <LinearGradient
            colors={["#211b80", "#5630dc", "#9a72ee"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[styles.hero, { paddingTop: insets.top + 20 }]}
          >
            <Text style={styles.brand}>Lay</Text>
            <Text
              style={styles.heroTitle}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              你的 Agent，随时继续。
            </Text>
          </LinearGradient>

          <View style={styles.sheet}>
            <Text style={styles.loginTitle}>欢迎回来</Text>
            <Text style={styles.loginSub}>登录以继续管理你的工作空间。</Text>

            {locked && !fallback ? (
              <>
                <Text style={styles.helper}>使用系统指纹或设备凭据登录。</Text>
                <Pressable style={styles.gradientBtn} onPress={onUnlock}>
                  <LinearGradient
                    colors={["#5524e8", "#3a08d1"]}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.gradientFill}
                  >
                    <Text style={styles.btnText}>验证指纹继续登录</Text>
                  </LinearGradient>
                </Pressable>
                <Pressable style={styles.unlockAlt} onPress={() => setFallback(true)}>
                  <Text style={styles.unlockText}>改用账号密码</Text>
                </Pressable>
              </>
            ) : (
              <>
                <Text style={styles.label}>账号</Text>
                <TextInput
                  style={styles.field}
                  value={username}
                  onChangeText={onUsernameChange}
                  autoCapitalize="none"
                  placeholder="用户名"
                  placeholderTextColor="#aaa4c1"
                />
                <Text style={styles.label}>密码</Text>
                <View style={styles.passwordWrap}>
                  <TextInput
                    style={styles.passwordInput}
                    value={password}
                    onChangeText={onPasswordChange}
                    secureTextEntry={!showPassword}
                    placeholder="密码"
                    placeholderTextColor="#aaa4c1"
                    returnKeyType="go"
                    onSubmitEditing={onLogin}
                  />
                  <Pressable style={styles.iconBtn} onPress={() => setShowPassword((v) => !v)}>
                    {showPassword ? (
                      <EyeOff color="#aaa4c1" size={20} />
                    ) : (
                      <Eye color="#aaa4c1" size={20} />
                    )}
                  </Pressable>
                </View>
                <Pressable style={styles.gradientBtn} onPress={onLogin}>
                  <LinearGradient
                    colors={["#5524e8", "#3a08d1"]}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.gradientFill}
                  >
                    <Text style={styles.btnText}>登录 Lay</Text>
                  </LinearGradient>
                </Pressable>
              </>
            )}

            {!!notice && <Text style={styles.error}>{notice}</Text>}

            <Text style={styles.label}>Relay</Text>
            <TextInput
              style={styles.field}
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

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#f8f7fd" },
  content: { flex: 1 },
  scroll: { flexGrow: 1 },
  hero: { height: 240, paddingHorizontal: 30, paddingBottom: 48, justifyContent: "space-between" },
  brand: { color: "#fff", fontSize: 22, fontWeight: "700" },
  heroTitle: {
    color: "#fff",
    fontSize: 30,
    fontWeight: "800",
    lineHeight: 37,
    letterSpacing: -0.8,
  },
  sheet: {
    flex: 1,
    minHeight: 500,
    marginTop: -20,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    backgroundColor: "#fff",
    paddingHorizontal: 26,
    paddingTop: 22,
    paddingBottom: 24,
    gap: 7,
  },
  loginTitle: { fontSize: 25, fontWeight: "800", letterSpacing: -0.5, color: "#17132d" },
  loginSub: { fontSize: 14, color: "#736f8a", marginBottom: 4 },
  label: { fontSize: 12, fontWeight: "600", color: "#736f8a", marginTop: 4 },
  field: {
    minHeight: 46,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(63,43,143,0.13)",
    borderRadius: radii.input,
    paddingHorizontal: 14,
    fontSize: 14,
    color: "#17132d",
  },
  passwordWrap: {
    minHeight: 46,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(63,43,143,0.13)",
    borderRadius: radii.input,
    flexDirection: "row",
    alignItems: "center",
  },
  passwordInput: { flex: 1, minHeight: 46, paddingHorizontal: 14, fontSize: 14, color: "#17132d" },
  iconBtn: { width: 42, height: 42, alignItems: "center", justifyContent: "center" },
  gradientBtn: { borderRadius: radii.button, overflow: "hidden", marginTop: 5 },
  gradientFill: {
    minHeight: 46,
    borderRadius: radii.button,
    alignItems: "center",
    justifyContent: "center",
  },
  btnText: { color: "#fff", fontWeight: "700" },
  unlockAlt: { alignSelf: "center", paddingVertical: 4, paddingHorizontal: 10 },
  unlockText: { fontSize: 13, fontWeight: "700", color: "#5630dc" },
  helper: { fontSize: 14, color: "#736f8a", textAlign: "center" },
  error: { fontSize: 14, color: "#b42363", textAlign: "center" },
});
