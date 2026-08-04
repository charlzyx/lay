import { LinearGradient } from "expo-linear-gradient";
import { Laptop, Moon, Sun } from "lucide-react-native";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { Host, User } from "../domain/types";
import { Empty } from "./Empty";
import { Setting } from "./Setting";

export function Me({
  user,
  hosts,
  hostId,
  connected,
  status,
  relayUrl,
  pairingCode,
  biometric,
  dark,
  onHostSelect,
  onPairingChange,
  onPair,
  onConnect,
  onDisconnect,
  onRelayChange,
  onThemeToggle,
  onBiometricToggle,
  onLogout,
}: {
  user: User;
  hosts: Host[];
  hostId: string;
  connected: boolean;
  status: string;
  relayUrl: string;
  pairingCode: string;
  biometric: boolean;
  dark: boolean;
  onHostSelect: (id: string) => void;
  onPairingChange: (v: string) => void;
  onPair: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onRelayChange: (v: string) => void;
  onThemeToggle: () => void;
  onBiometricToggle: () => void;
  onLogout: () => void;
}) {
  const onlineCount = hosts.filter((h) => h.online).length;

  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 12 }}>
      <LinearGradient
        colors={["#271c90", "#7146e8", "#a06bf2"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ padding: 20, borderRadius: 16, gap: 8 }}
      >
        <Text className="text-white/80 text-xs font-bold tracking-wider">LAY WORKSPACE</Text>
        <Text className="text-white text-3xl font-extrabold">{user.username}</Text>
        <Pressable onPress={onLogout} hitSlop={8}>
          <Text className="text-white text-sm font-bold">退出登录</Text>
        </Pressable>
      </LinearGradient>

      <View className="flex-row items-center justify-between mt-2.5">
        <Text className="text-text text-base font-bold">我的设备</Text>
        <Text className="text-muted text-sm">{onlineCount} 台在线</Text>
      </View>

      {hosts.length === 0 ? (
        <Empty text="输入机器码绑定一台 Host。" />
      ) : (
        hosts.map((host) => {
          const selected = host.id === hostId;
          return (
            <Pressable
              key={host.id}
              onPress={() => onHostSelect(host.id)}
              className={`p-4 rounded-2xl gap-1.5 ${
                selected ? "border-2 border-accent bg-selected" : "border border-[0.5px] border-border bg-surface"
              }`}
            >
              <View className="flex-row items-center justify-between">
                <View className="flex-row items-center gap-2.5">
                  <View
                    className={`w-[38px] h-[38px] rounded-xl items-center justify-center ${
                      selected ? "bg-accent" : "bg-background"
                    }`}
                  >
                    <Laptop color={selected ? "#fff" : "#5630dc"} size={19} />
                  </View>
                  <View>
                    <Text className="text-text text-base font-bold">
                      {host.displayName || host.hostname}
                    </Text>
                    <Text className="text-muted text-sm">
                      {host.os} · {host.arch}
                    </Text>
                  </View>
                </View>
                <Text
                  className={`text-sm font-bold ${host.online ? "text-success" : "text-muted"}`}
                >
                  {host.online ? "在线" : "离线"}
                </Text>
              </View>
              {selected && (
                <Text className="text-accent text-sm font-bold">
                  已选择 · 轻触下方按钮连接
                </Text>
              )}
            </Pressable>
          );
        })
      )}

      <Text className="text-muted text-sm text-center leading-5">
        轻触上方设备卡片即可选择。切换设备后再连接。
      </Text>

      <Pressable
        className={`min-h-[58px] rounded-2xl px-4.5 justify-center gap-0.5 ${
          connected ? "bg-warning-bg" : "bg-accent"
        }`}
        onPress={connected ? onDisconnect : onConnect}
      >
        <Text
          className={`text-base font-extrabold ${connected ? "text-error" : "text-white"}`}
        >
          {connected ? "断开设备" : "连接所选设备"}
        </Text>
        <Text
          className={`text-sm ${connected ? "text-error" : "text-white/80"}`}
        >
          {status}
        </Text>
      </Pressable>

      <Text className="text-muted text-xs font-bold tracking-wider uppercase mt-3">
        绑定新设备
      </Text>
      <View className="flex-row items-center gap-2">
        <TextInput
          className="flex-1 min-h-[46px] border border-[0.5px] border-border rounded-lg px-3.5 text-sm text-text bg-white"
          value={pairingCode}
          onChangeText={onPairingChange}
          placeholder="机器码"
          placeholderTextColor="#aaa4c1"
        />
        <Pressable
          className="min-h-[42px] px-3 bg-accent rounded items-center justify-center"
          onPress={onPair}
        >
          <Text className="text-white font-bold">绑定</Text>
        </Pressable>
      </View>

      <Text className="text-muted text-xs font-bold tracking-wider uppercase mt-3">
        偏好
      </Text>
      <View className="rounded-2xl bg-surface px-3.5">
        <Setting
          title="深色模式"
          description="默认亮色；需要时再开启。"
          value={dark}
          onChange={onThemeToggle}
          icon={
            dark ? (
              <Moon color="#a78bfa" size={19} />
            ) : (
              <Sun color="#5630dc" size={19} />
            )
          }
        />
        <Setting
          title="指纹登录"
          description="启动 Lay 时使用系统指纹或设备凭据登录。"
          value={biometric}
          onChange={onBiometricToggle}
        />
      </View>

      <Text className="text-muted text-xs font-bold tracking-wider uppercase mt-3">
        Relay
      </Text>
      <TextInput
        className="min-h-[46px] border border-[0.5px] border-border rounded-lg px-3.5 text-sm text-text bg-white"
        value={relayUrl}
        onChangeText={onRelayChange}
        placeholder="Relay 地址"
        placeholderTextColor="#aaa4c1"
        autoCapitalize="none"
      />
    </ScrollView>
  );
}
