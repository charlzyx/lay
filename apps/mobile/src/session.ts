import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";

const SESSION_KEY = "lay.accountSession";
const SESSION_MARKER = "lay.hasAccountSession";
const BIOMETRIC_KEY = "lay.biometricLogin";
const ENDPOINT_KEY = "lay.relayEndpoint";

const secureOptions = {
  requireAuthentication: true,
  authenticationPrompt: "验证身份以登录 Lay",
};

export async function loadBiometricLogin() {
  const value = await AsyncStorage.getItem(BIOMETRIC_KEY);
  return value !== "0";
}

export async function saveBiometricLogin(enabled: boolean) {
  await AsyncStorage.setItem(BIOMETRIC_KEY, enabled ? "1" : "0");
}

export async function saveSession(token: string, biometricLogin: boolean) {
  await SecureStore.deleteItemAsync(SESSION_KEY);
  await SecureStore.setItemAsync(SESSION_KEY, token, biometricLogin ? secureOptions : undefined);
  await AsyncStorage.setItem(SESSION_MARKER, "1");
}

export async function loadSession(biometricLogin: boolean) {
  return SecureStore.getItemAsync(SESSION_KEY, biometricLogin ? secureOptions : undefined);
}

export async function hasSavedSession() {
  return (await AsyncStorage.getItem(SESSION_MARKER)) === "1";
}

export async function clearSession() {
  await Promise.all([
    SecureStore.deleteItemAsync(SESSION_KEY),
    AsyncStorage.removeItem(SESSION_MARKER),
  ]);
}

export async function saveEndpoint(endpoint: string) {
  await AsyncStorage.setItem(ENDPOINT_KEY, endpoint);
}

export async function loadEndpoint() {
  return AsyncStorage.getItem(ENDPOINT_KEY);
}
