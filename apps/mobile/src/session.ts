import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

const key = "lay.accountSession";
const sessionMarkerKey = "lay.hasAccountSession";
const biometricLoginKey = "lay.biometricLogin";
const sessionOptions = {
  requireAuthentication: true,
  authenticationPrompt: "验证身份以登录 Lay",
};

export async function loadBiometricLogin() {
  if (Platform.OS === "web") return false;
  const value = await AsyncStorage.getItem(biometricLoginKey);
  return value !== "0";
}

export async function saveBiometricLogin(enabled: boolean) {
  if (Platform.OS !== "web") await AsyncStorage.setItem(biometricLoginKey, enabled ? "1" : "0");
}

export async function saveSession(token: string, biometricLogin: boolean) {
  if (Platform.OS === "web") {
    sessionStorage.setItem(key, token);
    return;
  }
  await SecureStore.deleteItemAsync(key);
  await SecureStore.setItemAsync(key, token, biometricLogin ? sessionOptions : undefined);
  await AsyncStorage.setItem(sessionMarkerKey, "1");
}

export async function loadSession(biometricLogin: boolean) {
  if (Platform.OS === "web") return sessionStorage.getItem(key);
  return SecureStore.getItemAsync(key, biometricLogin ? sessionOptions : undefined);
}

export async function hasSavedSession() {
  if (Platform.OS === "web") return Boolean(sessionStorage.getItem(key));
  return (await AsyncStorage.getItem(sessionMarkerKey)) === "1";
}

export async function clearSession() {
  if (Platform.OS === "web") {
    sessionStorage.removeItem(key);
    return;
  }
  await Promise.all([SecureStore.deleteItemAsync(key), AsyncStorage.removeItem(sessionMarkerKey)]);
}

export async function saveEndpoint(endpoint: string) {
  await AsyncStorage.setItem("lay.relayEndpoint", endpoint);
}

export async function loadEndpoint() {
  return AsyncStorage.getItem("lay.relayEndpoint");
}
